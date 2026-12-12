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

/**
 * Shield string literals and comments so macro substitution cannot touch them.
 * WGSL block comments nest; `//` consumes through end of line.
 */
function protectNonCodeRegions(
	line: string,
	initialBlockDepth = 0,
	marker = '###',
): ProtectedScan {
	const regions: string[] = [];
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
 * True when concatenating `left` + `right` would form a comment token
 * (line comment, block-comment open, or block-comment close).
 */
function wouldFormCommentToken(left: string, right: string): boolean {
	if (!left || !right) {
		return false;
	}
	const a = left[left.length - 1];
	const b = right[0];
	return (a === '/' && (b === '/' || b === '*')) || (a === '*' && b === '/');
}

/**
 * Splice preserved block-comment markers and a macro expansion after `prefix`
 * without ever turning `/` + `/*` into `//` (or forming `/*` / comment-closers).
 *
 * Markers are opaque (`###N###`), so spacing before comments is based on the
 * fact that preserved invocation-gap markers always restore to block comments
 * starting with `/`. Spacing before the expansion uses the expansion text.
 */
function spliceInvocationExpansion(
	prefix: string,
	preservedCommentMarkers: string,
	expansion: string,
): string {
	let out = prefix;

	if (preservedCommentMarkers) {
		// Restored markers begin with `/*` (a `/`), so guard `/`+`/` and `*`+`/`.
		if (out.endsWith('/') || out.endsWith('*')) {
			out += ' ';
		}
		out += preservedCommentMarkers;
		// A restored block comment ends with `/` from `*/`, which is safe before
		// whatever the expansion starts with (`*//`, `*/*`, `*/(` …).
		out += expansion;
		return out;
	}

	if (wouldFormCommentToken(out, expansion)) {
		out += ' ';
	}
	out += expansion;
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
				const newResult = result.replace(regex, () => {
					changed = true;
					return macro.value;
				});
				if (newResult !== result) {
					result = newResult;
					// Restart processing with newly expanded macros
					break;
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

					// Preserve intervening block-comment markers before the expansion,
					// but never let `/`+`/*` (or similar) fuse into a comment token.
					const prefix = result.substring(lastIndex, startIndex);
					const preservedComments = (match[1].match(new RegExp(`${marker}\\d+${marker}`, 'g')) || []).join('');
					newResult += spliceInvocationExpansion(prefix, preservedComments, expansion);
					lastIndex = i;
					functionMacroChanged = true;

					// Prevent a trailing `/` or `*` in the expansion from fusing with the
					// next source character (e.g. `2*` + `/b` looking like a comment closer).
					if (lastIndex < result.length && wouldFormCommentToken(newResult, result[lastIndex])) {
						newResult += ' ';
					}

					// Update the regex's lastIndex to avoid matching within the expansion
					functionLikeRegex.lastIndex = i;
				}

				if (functionMacroChanged) {
					newResult += result.substring(lastIndex);
					result = newResult;
					changed = true;
					// Restart processing with newly expanded macros
					break;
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
