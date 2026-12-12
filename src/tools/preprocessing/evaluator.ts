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

// Word boundaries keep suffixes inside numeric literals (0xFF, 1u, 1e5) intact.
const IDENTIFIER_PATTERN = /\b[a-zA-Z_][a-zA-Z0-9_]*\b/g;

type ExpansionBudget = {
	remaining: number;
	originalExpr: string;
};

function chargeBudget(budget: ExpansionBudget, amount: number): void {
	if (amount > budget.remaining) {
		throw new Error(
			`Macro expansion exceeded maximum length (${MAX_EXPANDED_LENGTH}) in "${budget.originalExpr.trim()}"`,
		);
	}
	budget.remaining -= amount;
}

/**
 * Expand object-like macros with C-preprocessor "blue paint": a macro is not
 * re-expanded inside its own expansion. Fragments are accumulated with a shared
 * remaining-length budget so oversized expansions throw before allocating them.
 */
function expandObjectMacros(
	expr: string,
	defines: Map<string, Macro>,
	originalExpr: string,
): string {
	const budget: ExpansionBudget = {
		remaining: MAX_EXPANDED_LENGTH,
		originalExpr,
	};

	const expand = (text: string, active: Set<string>): string => {
		const parts: string[] = [];
		let lastIndex = 0;
		// Fresh regex per call so recursive expansions don't clobber lastIndex.
		const identifierPattern = new RegExp(IDENTIFIER_PATTERN.source, 'g');

		let match: RegExpExecArray | null;
		while ((match = identifierPattern.exec(text)) !== null) {
			const index = match.index;
			const identifier = match[0];

			if (index > lastIndex) {
				const literal = text.slice(lastIndex, index);
				chargeBudget(budget, literal.length);
				parts.push(literal);
			}

			if (active.has(identifier)) {
				// Painted: leave the token unexpanded.
				chargeBudget(budget, identifier.length);
				parts.push(identifier);
			} else {
				const macro = defines.get(identifier);
				if (macro && !macro.params) {
					active.add(identifier);
					try {
						// Nested expand charges each fragment of the value as it goes.
						parts.push(expand(expandMacroValue(macro), active));
					} finally {
						active.delete(identifier);
					}
				} else {
					chargeBudget(budget, identifier.length);
					parts.push(identifier);
				}
			}

			lastIndex = index + identifier.length;
		}

		if (lastIndex < text.length) {
			const literal = text.slice(lastIndex);
			chargeBudget(budget, literal.length);
			parts.push(literal);
		}

		return parts.join('');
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
