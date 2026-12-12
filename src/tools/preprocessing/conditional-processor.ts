import { Macro, ConditionalState } from './types';
import { evaluateExpression, stripPreprocessorComments } from './evaluator';
import { expandMacros } from './macro-expander';
import { WgslPlusError } from '../../error';
import { SourceOrigin } from '../../source-origin';

/** Strip line/block comments from a #define value (quote-aware), then trim. */
function sanitizeDefineValue(value: string): string {
	return stripPreprocessorComments(value).trim();
}

type ConditionalFrame = ConditionalState & {
	origin: SourceOrigin;
};

/**
 * Scan a line for nested block-comment depth and a line-leading `#` directive
 * outside comments. WGSL block comments nest.
 */
function scanDirectiveLine(
	line: string,
	blockDepth: number,
): { depth: number; directive: string | null } {
	let depth = blockDepth;
	let index = 0;
	// A line that begins inside a block comment already has non-directive content
	// in the logical shader stream, so `#...` later on the same line after `*/`
	// is not a line-leading preprocessor directive.
	let onlyWhitespace = blockDepth === 0;
	let directive: string | null = null;

	while (index < line.length) {
		if (depth > 0) {
			if (line.startsWith('/*', index)) {
				depth += 1;
				index += 2;
				continue;
			}
			if (line.startsWith('*/', index)) {
				depth -= 1;
				onlyWhitespace = false;
				index += 2;
				continue;
			}
			index += 1;
			continue;
		}

		if (line.startsWith('//', index)) {
			if (directive !== null) {
				directive = line.slice(line.indexOf('#'), index).trim();
			}
			break;
		}

		if (line.startsWith('/*', index)) {
			depth = 1;
			onlyWhitespace = false;
			index += 2;
			continue;
		}

		const ch = line[index];
		// Skip quoted values including template literals so delimiters like `/*`
		// are not treated as real block-comment openers.
		if (ch === '"' || ch === "'" || ch === '`') {
			const quote = ch;
			onlyWhitespace = false;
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
			continue;
		}
		if (onlyWhitespace && /\s/.test(ch)) {
			index += 1;
			continue;
		}

		if (onlyWhitespace && ch === '#' && directive === null) {
			directive = line.slice(index).trim();
			onlyWhitespace = false;
			index += 1;
			continue;
		}

		onlyWhitespace = false;
		index += 1;
	}

	return { depth, directive };
}

function directiveName(directiveLine: string): string {
	const match = directiveLine.match(/^#([a-zA-Z_][a-zA-Z0-9_]*)?/);
	if (!match) {
		return '#';
	}
	return match[1] !== undefined ? `#${match[1]}` : '#';
}

/**
 * Processes a WGSL file for conditional compilation directives.
 *
 * When `origins` / `outOrigins` are provided, kept lines push matching origins
 * so downstream stages can map back to the original source locations.
 */
export function processConditionals(
	lines: string[],
	defines: Map<string, Macro>,
	origins?: SourceOrigin[],
	outOrigins?: SourceOrigin[],
): string[] {
	// Track conditional inclusion state
	const conditionalStack: ConditionalFrame[] = [];

	// Result lines
	const resultLines: string[] = [];

	let blockDepth = 0;

	const originAt = (index: number): SourceOrigin =>
		origins?.[index] ?? { line: index + 1 };

	const throwAt = (index: number, message: string): never => {
		throw new WgslPlusError(message, originAt(index));
	};

	const pushResult = (line: string, index: number, columnsUnmapped = false): void => {
		resultLines.push(line);
		if (outOrigins) {
			outOrigins.push(columnsUnmapped ? { ...originAt(index), columnsUnmapped: true } : originAt(index));
		}
	};

	const expandAt = (
		line: string,
		macros: Map<string, Macro>,
		index: number,
		initialBlockDepth = 0,
	): string => {
		try {
			return expandMacros(line, macros, { initialBlockDepth });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return throwAt(index, message);
		}
	};

	const evaluateAt = (expr: string, index: number): boolean => {
		try {
			return evaluateExpression(expr, defines);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return throwAt(index, message);
		}
	};

	const sanitizeAt = (value: string, index: number): string => {
		try {
			return sanitizeDefineValue(value);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return throwAt(index, message);
		}
	};

	const requireMacroName = (
		directiveLine: string,
		kind: string,
		index: number,
	): string => {
		const match = directiveLine.match(
			new RegExp(`^#${kind}\\s+([a-zA-Z_][a-zA-Z0-9_]*)\\s*$`),
		);
		if (!match) {
			return throwAt(index, `Invalid or missing macro name in #${kind}`);
		}
		return match[1];
	};

	/**
	 * Checks if we're currently including code based on conditional stack
	 */
	const isCurrentlyIncluding = (): boolean => {
		for (const state of conditionalStack) {
			if (!state.including) {
				return false;
			}
		}
		return true;
	};

	// Process each line
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		const startBlockDepth = blockDepth;
		const { depth, directive } = scanDirectiveLine(line, blockDepth);
		blockDepth = depth;

		if (directive !== null) {
			const directiveLine = directive;

			// Use regex to match directives with any whitespace pattern
			const defineMatch = directiveLine.match(/^#define(?:\s+|$)/);
			const undefMatch = directiveLine.match(/^#undef(?:\s+|$)/);
			const ifdefMatch = directiveLine.match(/^#ifdef(?:\s+|$)/);
			const ifndefMatch = directiveLine.match(/^#ifndef(?:\s+|$)/);
			const ifMatch = directiveLine.match(/^#if(?:\s+|$)/);
			const elifMatch = directiveLine.match(/^#elif(?:\s+|$)/);
			const elseMatch = directiveLine.match(/^#else(?:\s|$)/);
			const endifMatch = directiveLine.match(/^#endif(?:\s|$)/);
			const includeMatch = directiveLine.match(/^#include(?:\s|$)/);
			const bindingMatch = directiveLine.match(/^#binding(?:\s|$)/);
			const entrypointMatch = directiveLine.match(/^#entrypoint(?:\s|$)/);

			// #define directive
			if (defineMatch) {
				if (isCurrentlyIncluding()) {
					// First check if this is a function-like macro
					// Only match if the opening parenthesis is immediately after the macro name with possibly whitespace
					// And contains a valid parameter list (identifiers separated by commas)
					const functionLikeRegex = /^#define\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*(?:\s*,\s*[a-zA-Z_][a-zA-Z0-9_]*)*)\s*\)\s*(.*)$/;
					const functionLikeMatch = directiveLine.match(functionLikeRegex);

					if (functionLikeMatch) {
						const [, name, paramsStr, value] = functionLikeMatch;
						const params = paramsStr.split(",").map(param => param.trim());

						// Store the unexpanded value for function-like macros (comments stripped)
						defines.set(name, { value: sanitizeAt(value || "", i), params });
					} else {
						// Simple macro - extract the name first
						const macroNameMatch = directiveLine.match(/^#define\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
						if (!macroNameMatch) {
							throwAt(i, 'Invalid or missing macro name in #define');
						}
						const [, name] = macroNameMatch;
						const valueStartIndex = directiveLine.indexOf(name) + name.length;
						const value = sanitizeAt(directiveLine.substring(valueStartIndex), i);

						// For simple macros, expand any referenced macros in the value,
						// then strip comments again so expansions cannot reintroduce them.
						const expandedValue = value ? sanitizeAt(expandAt(value, new Map(defines), i), i) : "";

						defines.set(name, { value: expandedValue });
					}
				}
				continue;
			}

			// #undef directive
			if (undefMatch) {
				if (isCurrentlyIncluding()) {
					const name = requireMacroName(directiveLine, 'undef', i);
					defines.delete(name);
				}
				continue;
			}

			// #ifdef directive (must be checked before #if)
			if (ifdefMatch) {
				const result = isCurrentlyIncluding()
					? defines.has(requireMacroName(directiveLine, 'ifdef', i))
					: false;
				conditionalStack.push({
					including: result,
					hasBeenTrue: result,
					hasElse: false,
					origin: originAt(i),
				});
				continue;
			}

			// #ifndef directive
			if (ifndefMatch) {
				let result = false;
				if (isCurrentlyIncluding()) {
					const name = requireMacroName(directiveLine, 'ifndef', i);
					result = !defines.has(name);
				}
				conditionalStack.push({
					including: result,
					hasBeenTrue: result,
					hasElse: false,
					origin: originAt(i),
				});
				continue;
			}

			// #if directive
			if (ifMatch) {
				const expr = directiveLine.replace(/^#if\s*/, '').trim();
				const result = isCurrentlyIncluding() ? evaluateAt(expr, i) : false;
				conditionalStack.push({
					including: result,
					hasBeenTrue: result,
					hasElse: false,
					origin: originAt(i),
				});
				continue;
			}

			// #elif directive
			if (elifMatch) {
				if (conditionalStack.length === 0) {
					throwAt(i, "Unexpected #elif without matching #if");
				}

				const currentState = conditionalStack[conditionalStack.length - 1];

				// It's an error to have #elif after #else
				if (currentState.hasElse) {
					throwAt(i, "Unexpected #elif after #else");
				}

				// Only evaluate this branch if no previous branch in this if-chain has been true
				if (!currentState.hasBeenTrue) {
					const expr = directiveLine.replace(/^#elif\s*/, '').trim();
					const parentIncluding = conditionalStack.length > 1 ?
						conditionalStack[conditionalStack.length - 2].including : true;

					// Only evaluate if parent conditions allow this code to be included
					if (parentIncluding) {
						const result = evaluateAt(expr, i);
						currentState.including = result;
						if (result) {
							currentState.hasBeenTrue = true;
						}
					} else {
						currentState.including = false;
					}
				} else {
					// A previous branch was already true, so skip this one
					currentState.including = false;
				}
				continue;
			}

			// #else directive
			if (elseMatch) {
				if (conditionalStack.length === 0) {
					throwAt(i, "Unexpected #else without matching #if");
				}

				const currentState = conditionalStack[conditionalStack.length - 1];

				// Check if we've already seen an #else for this conditional
				if (currentState.hasElse) {
					throwAt(i, "Multiple #else directives for the same conditional");
				}

				// Mark that we've seen an #else
				currentState.hasElse = true;

				if (!currentState.hasBeenTrue) {
					const parentIncluding = conditionalStack.length > 1 ?
						conditionalStack[conditionalStack.length - 2].including : true;

					currentState.including = parentIncluding;
					currentState.hasBeenTrue = true;
				} else {
					currentState.including = false;
				}
				continue;
			}

			// #endif directive
			if (endifMatch) {
				if (conditionalStack.length === 0) {
					throwAt(i, "Unexpected #endif without matching #if");
				}

				conditionalStack.pop();
				continue;
			}

			// Leftover / malformed #include must not leak into WGSL
			if (includeMatch) {
				if (isCurrentlyIncluding()) {
					throwAt(i, `Unexpected #include directive (includes must be resolved during linking)`);
				}
				continue;
			}

			// Custom directives preserved for later pipeline stages
			if (bindingMatch || entrypointMatch) {
				if (isCurrentlyIncluding()) {
					pushResult(line, i);
				}
				continue;
			}

			// Unknown directives fail loudly outside inactive branches
			if (isCurrentlyIncluding()) {
				throwAt(i, `Unknown directive: ${directiveName(directiveLine)}`);
			}
			continue;
		}

		// Include the line if we're in an including state
		if (isCurrentlyIncluding()) {
			// Expand macros in code only; comments/strings stay verbatim, including
			// multi-line block comments continued via startBlockDepth.
			const expandedLine = expandAt(line, defines, i, startBlockDepth);
			pushResult(expandedLine, i, expandedLine !== line);
		}
	}

	// Check for unmatched #if/#ifdef/#ifndef
	if (conditionalStack.length > 0) {
		throw new WgslPlusError(
			"Unmatched #if, #ifdef, or #ifndef",
			conditionalStack[0].origin,
		);
	}

	return resultLines;
}
