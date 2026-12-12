import { Macro } from './types';

const STRING_QUOTE_CHARS = new Set(['"', "'", '`']);

export type ExpandMacrosOptions = {
	/** Nested WGSL block-comment depth carried from a previous line. */
	initialBlockDepth?: number;
};

type ProtectedScan = {
	text: string;
	regions: string[];
	blockDepth: number;
};

type PlaceholderMatch = {
	start: number;
	end: number;
	regionIndex: number;
};

/**
 * Shield string literals and comments so macro substitution cannot touch them.
 * WGSL block comments nest; `//` consumes through end of line.
 *
 * Pass an existing `regions` array to append newly protected spans (same marker /
 * continuing indices) — used to shield strings/comments introduced by a macro
 * expansion without renumbering earlier placeholders.
 */
function protectNonCodeRegions(
	line: string,
	initialBlockDepth = 0,
	marker = '###',
	regions: string[] = [],
): ProtectedScan {
	let text = '';
	let index = 0;
	let blockDepth = initialBlockDepth;

	const pushProtected = (value: string): void => {
		text += `${marker}${regions.length}${marker}`;
		regions.push(value);
	};

	const consumeBlockComment = (startIndex: number): number => {
		let cursor = startIndex;
		while (cursor < line.length && blockDepth > 0) {
			if (line.startsWith('/*', cursor)) {
				blockDepth += 1;
				cursor += 2;
				continue;
			}
			if (line.startsWith('*/', cursor)) {
				blockDepth -= 1;
				cursor += 2;
				continue;
			}
			cursor += 1;
		}
		return cursor;
	};

	// A line that continues an open block comment is protected until the nest closes.
	if (blockDepth > 0) {
		const end = consumeBlockComment(0);
		pushProtected(line.slice(0, end));
		index = end;
	}

	while (index < line.length) {
		const ch = line[index];

		// Preserve quoted strings so "//" / "/*" inside them are not comments.
		if (STRING_QUOTE_CHARS.has(ch)) {
			const start = index;
			const quote = ch;
			index += 1;
			while (index < line.length) {
				if (line[index] === '\\' && index + 1 < line.length) {
					index += 2;
					continue;
				}
				if (line[index] === quote) {
					index += 1;
					break;
				}
				index += 1;
			}
			pushProtected(line.slice(start, index));
			continue;
		}

		if (line.startsWith('//', index)) {
			const start = index;
			index += 2;
			while (index < line.length && line[index] !== '\n' && line[index] !== '\r') {
				index += 1;
			}
			// Keep the newline (if any) outside the comment so later lines still expand.
			pushProtected(line.slice(start, index));
			continue;
		}

		if (line.startsWith('/*', index)) {
			const start = index;
			blockDepth = 1;
			index = consumeBlockComment(index + 2);
			pushProtected(line.slice(start, index));
			continue;
		}

		text += ch;
		index += 1;
	}

	return { text, regions, blockDepth };
}

/**
 * Protect strings/comments inside a freshly expanded replacement, appending any
 * new protected regions to `regions` with the shared marker.
 */
function protectExpansionText(
	expansion: string,
	regions: string[],
	marker: string,
): string {
	return protectNonCodeRegions(expansion, 0, marker, regions).text;
}

/** Match `marker + digits + marker` starting at `index`, or null. */
function matchPlaceholderAt(
	text: string,
	index: number,
	marker: string,
): PlaceholderMatch | null {
	if (!text.startsWith(marker, index)) {
		return null;
	}
	let cursor = index + marker.length;
	if (cursor >= text.length || text[cursor] < '0' || text[cursor] > '9') {
		return null;
	}
	let regionIndex = 0;
	while (cursor < text.length && text[cursor] >= '0' && text[cursor] <= '9') {
		regionIndex = regionIndex * 10 + (text.charCodeAt(cursor) - 48);
		cursor += 1;
	}
	if (!text.startsWith(marker, cursor)) {
		return null;
	}
	return {
		start: index,
		end: cursor + marker.length,
		regionIndex,
	};
}

/** Match a placeholder that ends exactly at `end`, or null. */
function matchPlaceholderEndingAt(
	text: string,
	end: number,
	marker: string,
): PlaceholderMatch | null {
	if (end < marker.length * 2 + 1) {
		return null;
	}
	if (!text.endsWith(marker, end)) {
		return null;
	}
	let digitEnd = end - marker.length;
	let digitStart = digitEnd;
	while (digitStart > 0 && text[digitStart - 1] >= '0' && text[digitStart - 1] <= '9') {
		digitStart -= 1;
	}
	if (digitStart === digitEnd || digitStart < marker.length) {
		return null;
	}
	if (!text.startsWith(marker, digitStart - marker.length)) {
		return null;
	}
	const regionIndex = Number(text.slice(digitStart, digitEnd));
	if (!Number.isFinite(regionIndex)) {
		return null;
	}
	return {
		start: digitStart - marker.length,
		end,
		regionIndex,
	};
}

/**
 * Effective first character of `text`, resolving leading placeholders to their
 * underlying protected region text (skipping empty regions).
 */
function effectiveFirstChar(
	text: string,
	regions: string[],
	marker: string,
): string | null {
	let index = 0;
	while (index < text.length) {
		const placeholder = matchPlaceholderAt(text, index, marker);
		if (placeholder) {
			const region = regions[placeholder.regionIndex] ?? '';
			if (region.length > 0) {
				return region[0];
			}
			index = placeholder.end;
			continue;
		}
		return text[index];
	}
	return null;
}

/**
 * Up to `maxLen` effective trailing characters of `text`, resolving placeholders
 * to their underlying protected region text (skipping empty regions).
 */
function effectiveSuffix(
	text: string,
	regions: string[],
	marker: string,
	maxLen: number,
): string {
	let end = text.length;
	let suffix = '';
	while (end > 0 && suffix.length < maxLen) {
		const placeholder = matchPlaceholderEndingAt(text, end, marker);
		if (placeholder) {
			const region = regions[placeholder.regionIndex] ?? '';
			if (region.length > 0) {
				const need = maxLen - suffix.length;
				suffix = region.slice(-need) + suffix;
			}
			end = placeholder.start;
			continue;
		}
		suffix = text[end - 1] + suffix;
		end -= 1;
	}
	return suffix;
}

/**
 * True when concatenating `left` + `right` would form a comment token
 * (line comment, block open, or block close), resolving placeholders first.
 *
 * A slash after a block-comment closer is safe: the closer ends the comment and
 * the following slash begins ordinary code (e.g. division).
 */
function wouldFormCommentToken(
	left: string,
	right: string,
	regions: string[],
	marker: string,
): boolean {
	const b = effectiveFirstChar(right, regions, marker);
	if (!b) {
		return false;
	}
	const leftTail = effectiveSuffix(left, regions, marker, 2);
	if (!leftTail) {
		return false;
	}
	const a = leftTail[leftTail.length - 1];

	if (a === '/' && (b === '/' || b === '*')) {
		// A slash that closes a block comment (`*` + `/`) is already paired, so
		// the next `/` or `*` begins ordinary code. A bare `/` would form `//`/`/*`.
		return leftTail.length < 2 || leftTail[leftTail.length - 2] !== '*';
	}
	if (a === '*' && b === '/') {
		return true;
	}
	return false;
}

/** Concatenate with a separating space when a comment token would otherwise form. */
function joinAvoidingCommentTokens(
	left: string,
	right: string,
	regions: string[],
	marker: string,
): string {
	if (!left || !right) {
		return left + right;
	}
	if (wouldFormCommentToken(left, right, regions, marker)) {
		return `${left} ${right}`;
	}
	return left + right;
}

/**
 * Splice preserved block-comment markers and a macro expansion after `prefix`
 * without ever turning `/` + `/*` into `//` (or forming `/*` / comment-closers).
 */
function spliceInvocationExpansion(
	prefix: string,
	preservedCommentMarkers: string,
	expansion: string,
	regions: string[],
	marker: string,
): string {
	let out = joinAvoidingCommentTokens(prefix, preservedCommentMarkers, regions, marker);
	out = joinAvoidingCommentTokens(out, expansion, regions, marker);
	return out;
}

/**
 * Expands macros in a line of code.
 *
 * String literals and comments (line and nested block comments) are preserved
 * verbatim. Pass `initialBlockDepth` when a previous line left a block comment open.
 */
export function expandMacros(
	line: string,
	defines: Map<string, Macro>,
	options?: ExpandMacrosOptions,
): string {
	let marker = '###';
	while (line.includes(marker) || Array.from(defines.values()).some(macro => macro.value.includes(marker))) {
		marker += '#';
	}
	const { text: protectedLine, regions } = protectNonCodeRegions(
		line,
		options?.initialBlockDepth ?? 0,
		marker,
	);

	// Process macros on the protected line
	let result = protectedLine;
	let changed = true;
	let iterationCount = 0;
	const MAX_ITERATIONS = 100;  // Prevent infinite expansion loops

	// Build a sorted list of macros to process, longer names first to avoid partial replacements
	const sortedMacros = Array.from(defines.entries())
		.sort((a, b) => b[0].length - a[0].length);

	// Only block comments can act as whitespace between a macro name and `(`.
	const blockCommentMarkers = regions
		.map((region, i) => (region.startsWith('/*') || (i === 0 && (options?.initialBlockDepth ?? 0) > 0)) ? `${marker}${i}${marker}` : '')
		.filter(Boolean);
	const invocationGap = blockCommentMarkers.length
		? `(?:\\s|${blockCommentMarkers.join('|')})*`
		: '\\s*';

	// Iterate until no more expansions are possible or we reach max iterations
	while (changed && iterationCount < MAX_ITERATIONS) {
		changed = false;
		iterationCount++;

		// Process each macro
		for (const [name, macro] of sortedMacros) {
			if (!macro.params) {
				// Special handling for standalone "X is defined" pattern
				// Only apply this to complete lines that match exactly this pattern
				// (optionally followed by a protected trailing comment region).
				const isDefinedRegex = new RegExp(`^\\s*${name}\\s+is\\s+defined\\s*$`);
				const isDefinedWithCommentRegex = new RegExp(
					`^\\s*${name}\\s+is\\s+defined\\s*(${marker}\\d+${marker})?\\s*$`,
				);

				if (isDefinedRegex.test(result) || isDefinedWithCommentRegex.test(result)) {
					continue;
				}

				// Only replace complete identifiers (word boundaries). This also
				// covers single-letter macros so suffixes inside numeric literals
				// like 0u / 0xFF / 1e5 / 2A are never partially rewritten.
				const regex = new RegExp(`\\b${name}\\b`, "g");
				let match;
				let lastIndex = 0;
				let newResult = '';
				let objectMacroChanged = false;

				while ((match = regex.exec(result)) !== null) {
					const prefix = result.substring(lastIndex, match.index);
					// Shield strings/comments introduced by this replacement so later
					// macros cannot rewrite names inside them.
					const expansion = protectExpansionText(macro.value, regions, marker);
					newResult = joinAvoidingCommentTokens(
						joinAvoidingCommentTokens(newResult, prefix, regions, marker),
						expansion,
						regions,
						marker,
					);
					lastIndex = match.index + match[0].length;
					objectMacroChanged = true;

					// Guard expansion|following-placeholder (e.g. `a/` + `/* note */`).
					if (
						lastIndex < result.length &&
						wouldFormCommentToken(newResult, result.substring(lastIndex), regions, marker)
					) {
						newResult += ' ';
					}
				}

				if (objectMacroChanged) {
					newResult = joinAvoidingCommentTokens(
						newResult,
						result.substring(lastIndex),
						regions,
						marker,
					);
					// Self-referential macros (LONG → LONG) match but leave the text
					// unchanged; only restart when the line actually changed so later
					// macros still get a chance within the iteration budget.
					if (newResult !== result) {
						result = newResult;
						changed = true;
						break;
					}
				}
			} else {
				// Function-like macro
				const functionLikeRegex = new RegExp(`\\b${name}(${invocationGap})\\(`, "g");
				let match;
				let lastIndex = 0;
				let newResult = "";
				let functionMacroChanged = false;

				while ((match = functionLikeRegex.exec(result)) !== null) {
					const startIndex = match.index;
					const openParenIndex = startIndex + match[0].length - 1;

					// Extract arguments
					const args: string[] = [];
					let currentArg = "";
					let parenDepth = 1;
					let i = openParenIndex + 1;

					while (i < result.length && parenDepth > 0) {
						if (result[i] === "(") {
							parenDepth++;
							currentArg += result[i];
						} else if (result[i] === ")") {
							parenDepth--;
							if (parenDepth === 0) {
								// End of arguments
								if (currentArg.trim() || args.length > 0 || macro.params.length === 1) {
									args.push(currentArg.trim());
								}
							} else {
								currentArg += result[i];
							}
						} else if (result[i] === "," && parenDepth === 1) {
							args.push(currentArg.trim());
							currentArg = "";
						} else {
							currentArg += result[i];
						}

						i++;
					}

					if (args.length !== macro.params.length) {
						throw new Error(`Macro ${name} expects ${macro.params.length} arguments, got ${args.length}`);
					}

					// Perform argument substitution
					let expansion = macro.value;
					for (let j = 0; j < macro.params.length; j++) {
						const paramRegex = new RegExp(`\\b${macro.params[j]}\\b`, "g");
						expansion = expansion.replace(paramRegex, args[j]);
					}
					// Shield strings/comments introduced by this replacement so later
					// macros cannot rewrite names inside them (args outside strings
					// remain expandable on subsequent passes).
					expansion = protectExpansionText(expansion, regions, marker);

					// Preserve intervening block-comment markers before the expansion,
					// but never let `/`+`/*` (or similar) fuse into a comment token.
					const prefix = result.substring(lastIndex, startIndex);
					const preservedComments = (match[1].match(new RegExp(`${marker}\\d+${marker}`, 'g')) || []).join('');
					newResult += spliceInvocationExpansion(
						prefix,
						preservedComments,
						expansion,
						regions,
						marker,
					);
					lastIndex = i;
					functionMacroChanged = true;

					// Prevent a trailing `/` or `*` in the expansion from fusing with the
					// next source character — including when that character is hidden
					// behind a protected-region placeholder (e.g. `a/` + `/* note */`).
					if (
						lastIndex < result.length &&
						wouldFormCommentToken(newResult, result.substring(lastIndex), regions, marker)
					) {
						newResult += ' ';
					}

					// Update the regex's lastIndex to avoid matching within the expansion
					functionLikeRegex.lastIndex = i;
				}

				if (functionMacroChanged) {
					newResult = joinAvoidingCommentTokens(
						newResult,
						result.substring(lastIndex),
						regions,
						marker,
					);
					// Self-referential invocations (LONG(x) → LONG(x)) match but leave
					// the text unchanged; only restart when the line actually changed
					// so later macros still expand within the iteration budget.
					if (newResult !== result) {
						result = newResult;
						changed = true;
						break;
					}
				}
			}
		}
	}

	if (iterationCount >= MAX_ITERATIONS) {
		console.warn("Maximum macro expansion iterations reached. Possible recursive macro definition.");
	}

	// Restore protected strings/comments (function form so `$` in source is literal)
	for (let i = 0; i < regions.length; i++) {
		const placeholder = `${marker}${i}${marker}`;
		result = result.split(placeholder).join(regions[i]);
	}

	return result;
}
