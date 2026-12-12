import { Macro } from './types';

const STRING_QUOTE_CHARS = new Set(['"', "'", '`']);
const MAX_ITERATIONS = 100;

export type ExpandMacrosOptions = {
	/** Nested WGSL block-comment depth carried from a previous line. */
	initialBlockDepth?: number;
};

/**
 * True when concatenating `left` + `right` would form a comment token.
 * A slash that already closes a block comment is treated as paired.
 */
function wouldFormCommentToken(left: string, right: string): boolean {
	if (!left || !right) {
		return false;
	}
	const b = right[0];
	const a = left[left.length - 1];
	if (a === '/' && (b === '/' || b === '*')) {
		return left.length < 2 || left[left.length - 2] !== '*';
	}
	if (a === '*' && b === '/') {
		return true;
	}
	return false;
}

function joinAvoidingCommentTokens(left: string, right: string): string {
	if (!left || !right) {
		return left + right;
	}
	if (wouldFormCommentToken(left, right)) {
		return `${left} ${right}`;
	}
	return left + right;
}

function isIdentStart(ch: string): boolean {
	return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_';
}

function isIdentContinue(ch: string): boolean {
	return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function isWhitespace(ch: string): boolean {
	return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v';
}

/** Skip a string literal starting at `index` (opening quote). */
function skipString(text: string, index: number): number {
	const quote = text[index];
	let i = index + 1;
	while (i < text.length) {
		if (text[i] === '\\' && i + 1 < text.length) {
			i += 2;
			continue;
		}
		if (text[i] === quote) {
			return i + 1;
		}
		i += 1;
	}
	return text.length;
}

/** Skip a nested block comment starting at `index` (`/` of `/` `*`). */
function skipBlockComment(text: string, index: number): number {
	let depth = 1;
	let i = index + 2;
	while (i < text.length && depth > 0) {
		if (text.startsWith('/*', i)) {
			depth += 1;
			i += 2;
			continue;
		}
		if (text.startsWith('*/', i)) {
			depth -= 1;
			i += 2;
			continue;
		}
		i += 1;
	}
	return i;
}

/** Skip whitespace and complete nested block comments. */
function skipWsAndBlockComments(text: string, start: number): number {
	let i = start;
	while (i < text.length) {
		if (isWhitespace(text[i])) {
			i += 1;
			continue;
		}
		if (text.startsWith('/*', i)) {
			i = skipBlockComment(text, i);
			continue;
		}
		break;
	}
	return i;
}

/** Keep nested block comments from a call gap; drop whitespace. */
function extractGapBlockComments(gap: string): string {
	let out = '';
	let i = 0;
	while (i < gap.length) {
		if (gap.startsWith('/*', i)) {
			const start = i;
			i = skipBlockComment(gap, i);
			out += gap.slice(start, i);
			continue;
		}
		i += 1;
	}
	return out;
}

/**
 * True when scanning `text` from code context ends inside a line comment,
 * an unclosed block comment, or an unclosed string literal.
 */
function leavesOpenNonCodeState(text: string): boolean {
	let i = 0;
	let blockDepth = 0;
	let inString = false;
	let stringChar = '';

	while (i < text.length) {
		if (blockDepth > 0) {
			if (text.startsWith('/*', i)) {
				blockDepth += 1;
				i += 2;
				continue;
			}
			if (text.startsWith('*/', i)) {
				blockDepth -= 1;
				i += 2;
				continue;
			}
			i += 1;
			continue;
		}

		if (inString) {
			if (text[i] === '\\' && i + 1 < text.length) {
				i += 2;
				continue;
			}
			if (text[i] === stringChar) {
				inString = false;
				i += 1;
				continue;
			}
			i += 1;
			continue;
		}

		const ch = text[i];
		if (STRING_QUOTE_CHARS.has(ch)) {
			inString = true;
			stringChar = ch;
			i += 1;
			continue;
		}

		if (text.startsWith('//', i)) {
			i += 2;
			while (i < text.length && text[i] !== '\n' && text[i] !== '\r') {
				i += 1;
			}
			if (i >= text.length) {
				return true;
			}
			continue;
		}

		if (text.startsWith('/*', i)) {
			blockDepth = 1;
			i += 2;
			continue;
		}

		i += 1;
	}

	return blockDepth > 0 || inString;
}

/**
 * Parse a balanced argument list starting at `openParenIndex` (`(`).
 * Respects nested parens, strings, and line/block comments.
 */
function parseArgList(
	text: string,
	openParenIndex: number,
	expectedArity: number,
): { args: string[]; endIndex: number } | null {
	const args: string[] = [];
	let current = '';
	let parenDepth = 1;
	let i = openParenIndex + 1;

	const pushArg = (): void => {
		if (current.trim() || args.length > 0 || expectedArity === 1) {
			args.push(current.trim());
		}
		current = '';
	};

	while (i < text.length && parenDepth > 0) {
		const ch = text[i];

		if (STRING_QUOTE_CHARS.has(ch)) {
			const end = skipString(text, i);
			current += text.slice(i, end);
			i = end;
			continue;
		}

		if (text.startsWith('//', i)) {
			const start = i;
			i += 2;
			while (i < text.length && text[i] !== '\n' && text[i] !== '\r') {
				i += 1;
			}
			current += text.slice(start, i);
			continue;
		}

		if (text.startsWith('/*', i)) {
			const start = i;
			i = skipBlockComment(text, i);
			current += text.slice(start, i);
			continue;
		}

		if (ch === '(') {
			parenDepth += 1;
			current += ch;
			i += 1;
			continue;
		}

		if (ch === ')') {
			parenDepth -= 1;
			if (parenDepth === 0) {
				pushArg();
				i += 1;
				break;
			}
			current += ch;
			i += 1;
			continue;
		}

		if (ch === ',' && parenDepth === 1) {
			pushArg();
			i += 1;
			continue;
		}

		current += ch;
		i += 1;
	}

	if (parenDepth !== 0) {
		return null;
	}

	return { args, endIndex: i };
}

function substituteParams(body: string, params: string[], args: string[]): string {
	let expansion = body;
	for (let j = 0; j < params.length; j++) {
		const paramRegex = new RegExp(`\\b${params[j]}\\b`, 'g');
		expansion = expansion.replace(paramRegex, args[j]);
	}
	return expansion;
}

function isExactIsDefinedLine(result: string, name: string): boolean {
	const exact = new RegExp(`^\\s*${name}\\s+is\\s+defined\\s*$`);
	const withLineComment = new RegExp(`^\\s*${name}\\s+is\\s+defined\\s*//[^\\n]*$`);
	return exact.test(result) || withLineComment.test(result);
}

function replacementStartsWithOpenParen(text: string): boolean {
	const afterGap = skipWsAndBlockComments(text, 0);
	return afterGap < text.length && text[afterGap] === '(';
}

/** True for empty string and text that is only whitespace / complete block comments. */
function isOnlyWhitespaceAndBlockComments(text: string): boolean {
	let i = 0;
	while (i < text.length) {
		if (isWhitespace(text[i])) {
			i += 1;
			continue;
		}
		if (text.startsWith('/*', i)) {
			i = skipBlockComment(text, i);
			continue;
		}
		return false;
	}
	return true;
}

/**
 * True when `text` ends in code with a function-like macro name, ignoring
 * trailing whitespace and complete block comments.
 */
function replacementEndsWithFunctionLikeName(
	text: string,
	defines: Map<string, Macro>,
): boolean {
	let i = 0;
	let blockDepth = 0;
	let pendingIdent: string | null = null;

	while (i < text.length) {
		if (blockDepth > 0) {
			if (text.startsWith('/*', i)) {
				blockDepth += 1;
				i += 2;
				continue;
			}
			if (text.startsWith('*/', i)) {
				blockDepth -= 1;
				i += 2;
				continue;
			}
			i += 1;
			continue;
		}

		if (STRING_QUOTE_CHARS.has(text[i])) {
			pendingIdent = null;
			i = skipString(text, i);
			continue;
		}

		if (text.startsWith('//', i)) {
			i += 2;
			while (i < text.length && text[i] !== '\n' && text[i] !== '\r') {
				i += 1;
			}
			continue;
		}

		if (text.startsWith('/*', i)) {
			i = skipBlockComment(text, i);
			continue;
		}

		if (isWhitespace(text[i])) {
			i += 1;
			continue;
		}

		if (isIdentStart(text[i])) {
			const start = i;
			i += 1;
			while (i < text.length && isIdentContinue(text[i])) {
				i += 1;
			}
			pendingIdent = text.slice(start, i);
			continue;
		}

		pendingIdent = null;
		i += 1;
	}

	if (!pendingIdent) {
		return false;
	}
	const macro = defines.get(pendingIdent);
	return !!(macro && macro.params);
}

/**
 * Expands macros by scanning the real text directly (no placeholders).
 * Comments and strings are copied verbatim; macros expand only in code.
 * Pass `initialBlockDepth` when a previous line left a block comment open.
 */
export function expandMacros(
	line: string,
	defines: Map<string, Macro>,
	options?: ExpandMacrosOptions,
): string {
	let result = line;
	let changed = true;
	let iterationCount = 0;
	const initialBlockDepth = options?.initialBlockDepth ?? 0;

	while (changed && iterationCount < MAX_ITERATIONS) {
		changed = false;
		iterationCount += 1;

		let output = '';
		let index = 0;
		let blockDepth = initialBlockDepth;
		let breakForOpenState = false;
		let expansionsThisPass = 0;
		let pendingFunctionMacro = false;

		/**
		 * Splice `replacement` after `prefix`, updating `result`.
		 * Continues the same pass afterward unless the replacement leaves an
		 * open comment/string state (then the next full pass rescans).
		 */
		const applyReplacement = (
			prefix: string,
			replacement: string,
			endIndex: number,
			expandedIdent: string,
		): void => {
			const withReplacement = joinAvoidingCommentTokens(prefix, replacement);
			const rest = result.slice(endIndex);
			result = joinAvoidingCommentTokens(withReplacement, rest);
			changed = true;
			expansionsThisPass += 1;

			if (leavesOpenNonCodeState(replacement)) {
				// Remainder stays on `result` for the next full-line pass
				// (e.g. NOTE → // comment must shield the rest of the line).
				breakForOpenState = true;
				return;
			}

			// Only end the pass for `(` when a bare function-like name is waiting
			// (F OPEN … with OPEN → `(`). Ordinary X → (1) must keep going.
			if (pendingFunctionMacro && replacementStartsWithOpenParen(replacement)) {
				breakForOpenState = true;
				return;
			}

			// Empty / whitespace / complete block-comment replacements must not
			// clear a pending function-like name (F EMPTY OPEN …).
			if (!isOnlyWhitespaceAndBlockComments(replacement)) {
				pendingFunctionMacro = replacementEndsWithFunctionLikeName(
					replacement,
					defines,
				);
			}

			const spacedBefore = wouldFormCommentToken(prefix, replacement);
			const replacementStart = prefix.length + (spacedBefore ? 1 : 0);

			// If the replacement begins with the same identifier we just expanded,
			// continue after it to avoid infinite in-pass recursion
			// (RECURSIVE → RECURSIVE + 1). Same when this pass has already done a
			// large number of expansions (mutual recursion FOO ↔ BAR).
			const leadsWithSameIdent =
				replacement.length >= expandedIdent.length &&
				replacement.startsWith(expandedIdent) &&
				(replacement.length === expandedIdent.length ||
					!isIdentContinue(replacement[expandedIdent.length]));

			const continueAfter =
				leadsWithSameIdent || expansionsThisPass >= MAX_ITERATIONS;

			if (continueAfter) {
				output = withReplacement;
				if (rest.length > 0 && wouldFormCommentToken(withReplacement, rest)) {
					output += ' ';
				}
				index = output.length;
			} else {
				// Rescan from the replacement start so newly introduced macros
				// (A → F /* c */) can expand in this same pass.
				output = spacedBefore ? `${prefix} ` : prefix;
				index = replacementStart;
			}
		};

		while (index < result.length && !breakForOpenState) {
			if (blockDepth > 0) {
				if (result.startsWith('/*', index)) {
					output += '/*';
					blockDepth += 1;
					index += 2;
					continue;
				}
				if (result.startsWith('*/', index)) {
					output += '*/';
					blockDepth -= 1;
					index += 2;
					continue;
				}
				output += result[index];
				index += 1;
				continue;
			}

			const ch = result[index];

			if (STRING_QUOTE_CHARS.has(ch)) {
				pendingFunctionMacro = false;
				const end = skipString(result, index);
				output += result.slice(index, end);
				index = end;
				continue;
			}

			if (result.startsWith('//', index)) {
				pendingFunctionMacro = false;
				const start = index;
				index += 2;
				while (index < result.length && result[index] !== '\n' && result[index] !== '\r') {
					index += 1;
				}
				// Keep the newline (if any) outside the comment so later lines still expand.
				output += result.slice(start, index);
				continue;
			}

			if (result.startsWith('/*', index)) {
				// Complete block comments do not clear a pending function-like name.
				const end = skipBlockComment(result, index);
				output += result.slice(index, end);
				index = end;
				continue;
			}

			if (isIdentStart(ch) && (index === 0 || !isIdentContinue(result[index - 1]))) {
				let end = index + 1;
				while (end < result.length && isIdentContinue(result[end])) {
					end += 1;
				}
				const ident = result.slice(index, end);
				const macro = defines.get(ident);

				if (macro?.params) {
					const afterGap = skipWsAndBlockComments(result, end);
					if (result[afterGap] === '(') {
						const parsed = parseArgList(result, afterGap, macro.params.length);
						if (!parsed) {
							output += ident;
							pendingFunctionMacro = true;
							index = end;
							continue;
						}

						if (parsed.args.length !== macro.params.length) {
							throw new Error(
								`Macro ${ident} expects ${macro.params.length} arguments, got ${parsed.args.length}`,
							);
						}

						const gap = result.slice(end, afterGap);
						const gapComments = extractGapBlockComments(gap);
						const expansion = substituteParams(macro.value, macro.params, parsed.args);
						const originalSlice = result.slice(index, parsed.endIndex);
						const replacement = gapComments + expansion;

						if (replacement !== originalSlice) {
							pendingFunctionMacro = false;
							applyReplacement(output, replacement, parsed.endIndex, ident);
							continue;
						}

						// Identical expansion (e.g. F(x) → F(x)): still scan arguments.
						output += result.slice(index, afterGap + 1);
						pendingFunctionMacro = false;
						index = afterGap + 1;
						continue;
					}

					// Function-like name not followed by `(` — may get a deferred `(`.
					output += ident;
					pendingFunctionMacro = true;
					index = end;
					continue;
				}

				if (macro && !macro.params) {
					if (isExactIsDefinedLine(result, ident)) {
						pendingFunctionMacro = false;
						output += ident;
						index = end;
						continue;
					}

					if (macro.value !== ident) {
						applyReplacement(output, macro.value, end, ident);
						continue;
					}

					pendingFunctionMacro = false;
					output += ident;
					index = end;
					continue;
				}

				pendingFunctionMacro = false;
				output += ident;
				index = end;
				continue;
			}

			if (isWhitespace(ch)) {
				output += ch;
				index += 1;
				continue;
			}

			pendingFunctionMacro = false;
			output += ch;
			index += 1;
		}

		if (!breakForOpenState) {
			result = output;
		}
	}

	if (iterationCount >= MAX_ITERATIONS) {
		console.warn('Maximum macro expansion iterations reached. Possible recursive macro definition.');
	}

	return result;
}
