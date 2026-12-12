import { Macro } from './types';

const STRING_QUOTE_CHARS = new Set(['"', "'", '`']);

function hasStringLiteral(expr: string): boolean {
	return /["'`]/.test(expr);
}

function rejectStringLiterals(expr: string, originalExpr: string): void {
	if (hasStringLiteral(expr)) {
		throw new Error(
			`Malformed preprocessor expression: "${originalExpr.trim()}" (string literals are not allowed)`,
		);
	}
}

/**
 * Strip line and nested block comments from a preprocessor expression or macro value.
 * Block comments are replaced with a single space so adjacent tokens do not glue.
 * Quoted string literals (including template literals) are preserved so delimiters
 * inside them are not treated as comments.
 * Throws when a block comment is left unterminated.
 */
export function stripPreprocessorComments(expr: string): string {
	let result = '';
	let index = 0;
	let blockDepth = 0;

	while (index < expr.length) {
		if (blockDepth > 0) {
			if (expr.startsWith('/*', index)) {
				blockDepth += 1;
				index += 2;
				continue;
			}
			if (expr.startsWith('*/', index)) {
				blockDepth -= 1;
				index += 2;
				if (blockDepth === 0) {
					result += ' ';
				}
				continue;
			}
			index += 1;
			continue;
		}

		const ch = expr[index];

		// Preserve quoted strings so "/*" / "//" / `/*` inside them are not comments.
		if (STRING_QUOTE_CHARS.has(ch)) {
			const quote = ch;
			result += ch;
			index += 1;
			while (index < expr.length) {
				const c = expr[index];
				result += c;
				if (c === '\\' && index + 1 < expr.length) {
					result += expr[index + 1];
					index += 2;
					continue;
				}
				index += 1;
				if (c === quote) {
					break;
				}
			}
			continue;
		}

		if (expr.startsWith('//', index)) {
			break;
		}

		if (expr.startsWith('/*', index)) {
			blockDepth = 1;
			index += 2;
			continue;
		}

		result += ch;
		index += 1;
	}

	if (blockDepth > 0) {
		throw new Error(
			`Malformed preprocessor expression: "${expr.trim()}" (unterminated block comment)`,
		);
	}

	return result;
}

function effectiveToken(name: string, defines: Map<string, Macro>): string {
	const macro = defines.get(name);
	if (macro && !macro.params) {
		// Empty macros behave like 0 in comparisons; otherwise use the expansion text
		// with comments stripped so token comparisons stay stable.
		const value = stripPreprocessorComments(macro.value || '0').trim();
		return value || '0';
	}
	// Undefined identifiers (and function-like macros without args) keep their spelling
	// so `RENDERER == VULKAN` can compare the expanded token to the name VULKAN.
	return name;
}

function expandMacroValue(macro: Macro): string {
	const stripped = stripPreprocessorComments(macro.value || '0').trim();
	return stripped || '0';
}

/** Defense-in-depth cap on a fully expanded #if/#elif expression. */
const MAX_EXPANDED_LENGTH = 65536;

function ensureExpansionLength(text: string, originalExpr: string): string {
	if (text.length > MAX_EXPANDED_LENGTH) {
		throw new Error(
			`Macro expansion exceeded maximum length (${MAX_EXPANDED_LENGTH}) in "${originalExpr.trim()}"`,
		);
	}
	return text;
}

/**
 * Expand object-like macros with C-preprocessor "blue paint": a macro is not
 * re-expanded inside its own expansion. Also enforces MAX_EXPANDED_LENGTH.
 */
function expandObjectMacros(
	expr: string,
	defines: Map<string, Macro>,
	originalExpr: string,
): string {
	const expand = (text: string, active: Set<string>): string => {
		ensureExpansionLength(text, originalExpr);

		const replaced = text.replace(/\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g, (match, identifier: string) => {
			if (active.has(identifier)) {
				// Already expanding this macro — leave the token painted.
				return match;
			}

			const macro = defines.get(identifier);
			if (!macro || macro.params) {
				return match;
			}

			active.add(identifier);
			try {
				const value = ensureExpansionLength(expandMacroValue(macro), originalExpr);
				return ensureExpansionLength(expand(value, active), originalExpr);
			} finally {
				active.delete(identifier);
			}
		});

		return ensureExpansionLength(replaced, originalExpr);
	};

	return expand(expr, new Set());
}

/**
 * Evaluates a preprocessor conditional expression (whether conditions are true or false).
 * Throws on empty or malformed expressions instead of silently returning false.
 */
export function evaluateExpression(expr: string, defines: Map<string, Macro>): boolean {
	const originalExpr = expr;

	if (!expr.trim()) {
		throw new Error(`Malformed preprocessor expression: empty condition`);
	}

	// Remove comments before defined() validation / evaluation so words inside
	// /* defined */ or // defined() are not treated as operators.
	expr = stripPreprocessorComments(expr);

	if (!expr.trim()) {
		throw new Error(`Malformed preprocessor expression: empty condition`);
	}

	// C-style #if does not allow string literals; never let JS treat them as truthy.
	rejectStringLiterals(expr, originalExpr);

	// Replace defined() operator
	expr = expr.replace(/defined\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\)/g, (_, name) => {
		return defines.has(name) ? "1" : "0";
	});

	if (/\bdefined\b/.test(expr)) {
		throw new Error(`Malformed preprocessor expression: "${originalExpr.trim()}" (invalid defined operator)`);
	}

	// Resolve identifier == / != identifier with C-preprocessor-compatible token comparison
	// so cases like RENDERER == VULKAN (RENDERER expands to VULKAN) become 1/0 before eval.
	expr = expr.replace(
		/\b([a-zA-Z_][a-zA-Z0-9_]*)\s*(==|!=)\s*([a-zA-Z_][a-zA-Z0-9_]*)\b/g,
		(match, left, op, right) => {
			const leftToken = effectiveToken(left, defines);
			const rightToken = effectiveToken(right, defines);
			if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(leftToken) || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(rightToken)) {
				return match;
			}
			const equal = leftToken === rightToken;
			if (op === '==') {
				return equal ? '1' : '0';
			}
			return equal ? '0' : '1';
		},
	);

	// Expand object-like macros with recursion paint + length limit so aliases
	// like #define X Y / #define Y "hello" still surface strings, without
	// allowing #define X X+X to explode.
	expr = expandObjectMacros(expr, defines, originalExpr);

	// Reject strings introduced by macro expansion BEFORE turning leftover
	// identifiers (including words inside quotes) into 0.
	rejectStringLiterals(expr, originalExpr);

	// Remaining identifiers are undefined (or unexpanded function-like macros).
	expr = expr.replace(/\b([a-zA-Z_][a-zA-Z0-9_]*)\b/g, '0');

	// Strip comments again after expansion (nested block comments from macro values
	// are not valid JavaScript comments and must be removed with WGSL nesting rules).
	expr = stripPreprocessorComments(expr);

	// Process the expression to convert C-style operators to JavaScript
	expr = expr.replace(/(\s*)(!=|==|&&|\|\||!)(\s*)/g, (match, before, op, after) => {
		switch (op) {
			case '!=': return before + '!==' + after;
			case '==': return before + '===' + after;
			case '&&': return before + '&&' + after;
			case '||': return before + '||' + after;
			case '!': return before + '!' + after;
			default: return match;
		}
	});

	// For standalone numbers (not part of comparisons), treat non-zero as true
	if (/^\s*\d+\s*$/.test(expr)) {
		const val = parseInt(expr.trim(), 10);
		return val !== 0;
	}

	try {
		// Evaluate the expression directly
		return eval(expr) ? true : false;
	} catch (e) {
		const detail = e instanceof Error ? e.message : String(e);
		throw new Error(
			`Malformed preprocessor expression: "${originalExpr.trim()}" (${detail})`,
		);
	}
}
