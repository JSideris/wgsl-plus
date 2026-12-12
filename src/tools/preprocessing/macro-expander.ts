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
		let restarted = false;

		const applyReplacement = (prefix: string, replacement: string, endIndex: number): void => {
			const rest = result.slice(endIndex);
			result = joinAvoidingCommentTokens(joinAvoidingCommentTokens(prefix, replacement), rest);
			changed = true;
			restarted = true;
		};

		while (index < result.length && !restarted) {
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
				const end = skipString(result, index);
				output += result.slice(index, end);
				index = end;
				continue;
			}

			if (result.startsWith('//', index)) {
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
							index = end;
							continue;
						}

						if (parsed.args.length !== macro.params.length) {
							throw new Error(
								`Macro ${ident} expects ${macro.params.length} arguments, got ${parsed.args.length}`,
							);
						}

						const gapComments = extractGapBlockComments(result.slice(end, afterGap));
						const expansion = substituteParams(macro.value, macro.params, parsed.args);
						const originalSlice = result.slice(index, parsed.endIndex);
						const replacement = gapComments + expansion;

						if (replacement !== originalSlice) {
							applyReplacement(output, replacement, parsed.endIndex);
							break;
						}

						output += originalSlice;
						index = parsed.endIndex;
						continue;
					}
				}

				if (macro && !macro.params) {
					if (isExactIsDefinedLine(result, ident)) {
						output += ident;
						index = end;
						continue;
					}

					if (macro.value !== ident) {
						applyReplacement(output, macro.value, end);
						break;
					}

					output += ident;
					index = end;
					continue;
				}

				output += ident;
				index = end;
				continue;
			}

			output += ch;
			index += 1;
		}

		if (!restarted) {
			result = output;
		}
	}

	if (iterationCount >= MAX_ITERATIONS) {
		console.warn('Maximum macro expansion iterations reached. Possible recursive macro definition.');
	}

	return result;
}
