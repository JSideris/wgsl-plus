import path from "path";
import * as fs from 'fs';
import { WgslPlusError } from '../error';
import { SourceOrigin, splitLines } from '../source-origin';
import { evaluateExpression, stripPreprocessorComments } from './preprocessing/evaluator';
import { expandMacros } from './preprocessing/macro-expander';
import { ConditionalState, Macro } from './preprocessing/types';

const INCLUDE_PATTERN = /^#include\s+"(.+)"\s*$/;

export type LinkResult = {
	code: string;
	origins: SourceOrigin[];
};

type ConditionalFrame = ConditionalState & {
	origin: SourceOrigin;
};

type LinkContext = {
	processing: Set<string>;
	processingStack: string[];
	/** Files expanded while their enclosing conditional branch was active. */
	included: Set<string>;
	includedLines: string[];
	origins: SourceOrigin[];
	/** Shadow macro table used only to decide which `#include`s are active. */
	defines: Map<string, Macro>;
	conditionalStack: ConditionalFrame[];
};

/**
 * Normalize an `#include` path so `./x`, `sub/../x`, and `\` vs `/` spellings
 * collapse to the same absolute key under `path.resolve`.
 */
function resolveIncludePath(fromFile: string, includePath: string): string {
	const normalizedInclude = includePath.replace(/\\/g, '/');
	return path.resolve(path.dirname(fromFile), normalizedInclude);
}

function formatCycleChain(stack: string[], nextPath: string): string {
	return [...stack, nextPath].map((entry) => path.basename(entry)).join(' -> ');
}

function isCurrentlyIncluding(stack: ConditionalFrame[]): boolean {
	for (const state of stack) {
		if (!state.including) {
			return false;
		}
	}
	return true;
}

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

function sanitizeDefineValue(value: string): string {
	return stripPreprocessorComments(value).trim();
}

function applyDefine(directiveLine: string, defines: Map<string, Macro>, location: SourceOrigin): void {
	const functionLikeRegex =
		/^#define\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*(?:\s*,\s*[a-zA-Z_][a-zA-Z0-9_]*)*)\s*\)\s*(.*)$/;
	const functionLikeMatch = directiveLine.match(functionLikeRegex);

	try {
		if (functionLikeMatch) {
			const [, name, paramsStr, value] = functionLikeMatch;
			const params = paramsStr.split(',').map((param) => param.trim());
			defines.set(name, { value: sanitizeDefineValue(value || ''), params });
			return;
		}

		const macroNameMatch = directiveLine.match(/^#define\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
		if (!macroNameMatch) {
			throw new WgslPlusError('Invalid or missing macro name in #define', location);
		}
		const [, name] = macroNameMatch;
		const valueStartIndex = directiveLine.indexOf(name) + name.length;
		const value = sanitizeDefineValue(directiveLine.substring(valueStartIndex));
		const expandedValue = value
			? sanitizeDefineValue(expandMacros(value, new Map(defines)))
			: '';
		defines.set(name, { value: expandedValue });
	} catch (error) {
		if (error instanceof WgslPlusError) {
			throw error;
		}
		const message = error instanceof Error ? error.message : String(error);
		throw new WgslPlusError(message, location);
	}
}

function requireMacroName(
	directiveLine: string,
	kind: string,
	location: SourceOrigin,
): string {
	const match = directiveLine.match(
		new RegExp(`^#${kind}\\s+([a-zA-Z_][a-zA-Z0-9_]*)\\s*$`),
	);
	if (!match) {
		throw new WgslPlusError(`Invalid or missing macro name in #${kind}`, location);
	}
	return match[1];
}

function evaluateAt(
	expr: string,
	defines: Map<string, Macro>,
	location: SourceOrigin,
): boolean {
	try {
		return evaluateExpression(expr, defines);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new WgslPlusError(message, location);
	}
}

function emitLine(ctx: LinkContext, line: string, origin: SourceOrigin): void {
	ctx.includedLines.push(line);
	ctx.origins.push(origin);
}

/**
 * Update the conditional stack / shadow defines for a non-include directive.
 * Always returns whether the original source line should still be emitted
 * (linker leaves directives for the preprocessor; only `#include` is consumed).
 */
function handleNonIncludeDirective(
	directiveLine: string,
	ctx: LinkContext,
	location: SourceOrigin,
): void {
	const defineMatch = directiveLine.match(/^#define(?:\s+|$)/);
	const undefMatch = directiveLine.match(/^#undef(?:\s+|$)/);
	const ifdefMatch = directiveLine.match(/^#ifdef(?:\s+|$)/);
	const ifndefMatch = directiveLine.match(/^#ifndef(?:\s+|$)/);
	const ifMatch = directiveLine.match(/^#if(?:\s+|$)/);
	const elifMatch = directiveLine.match(/^#elif(?:\s+|$)/);
	const elseMatch = directiveLine.match(/^#else(?:\s|$)/);
	const endifMatch = directiveLine.match(/^#endif(?:\s|$)/);

	if (defineMatch) {
		if (isCurrentlyIncluding(ctx.conditionalStack)) {
			applyDefine(directiveLine, ctx.defines, location);
		}
		return;
	}

	if (undefMatch) {
		if (isCurrentlyIncluding(ctx.conditionalStack)) {
			const name = requireMacroName(directiveLine, 'undef', location);
			ctx.defines.delete(name);
		}
		return;
	}

	if (ifdefMatch) {
		const result = isCurrentlyIncluding(ctx.conditionalStack)
			? ctx.defines.has(requireMacroName(directiveLine, 'ifdef', location))
			: false;
		ctx.conditionalStack.push({
			including: result,
			hasBeenTrue: result,
			hasElse: false,
			origin: location,
		});
		return;
	}

	if (ifndefMatch) {
		let result = false;
		if (isCurrentlyIncluding(ctx.conditionalStack)) {
			const name = requireMacroName(directiveLine, 'ifndef', location);
			result = !ctx.defines.has(name);
		}
		ctx.conditionalStack.push({
			including: result,
			hasBeenTrue: result,
			hasElse: false,
			origin: location,
		});
		return;
	}

	if (ifMatch) {
		const expr = directiveLine.replace(/^#if\s*/, '').trim();
		const result = isCurrentlyIncluding(ctx.conditionalStack)
			? evaluateAt(expr, ctx.defines, location)
			: false;
		ctx.conditionalStack.push({
			including: result,
			hasBeenTrue: result,
			hasElse: false,
			origin: location,
		});
		return;
	}

	if (elifMatch) {
		if (ctx.conditionalStack.length === 0) {
			throw new WgslPlusError('Unexpected #elif without matching #if', location);
		}
		const currentState = ctx.conditionalStack[ctx.conditionalStack.length - 1];
		if (currentState.hasElse) {
			throw new WgslPlusError('Unexpected #elif after #else', location);
		}
		if (!currentState.hasBeenTrue) {
			const expr = directiveLine.replace(/^#elif\s*/, '').trim();
			const parentIncluding =
				ctx.conditionalStack.length > 1
					? ctx.conditionalStack[ctx.conditionalStack.length - 2].including
					: true;
			if (parentIncluding) {
				const result = evaluateAt(expr, ctx.defines, location);
				currentState.including = result;
				if (result) {
					currentState.hasBeenTrue = true;
				}
			} else {
				currentState.including = false;
			}
		} else {
			currentState.including = false;
		}
		return;
	}

	if (elseMatch) {
		if (ctx.conditionalStack.length === 0) {
			throw new WgslPlusError('Unexpected #else without matching #if', location);
		}
		const currentState = ctx.conditionalStack[ctx.conditionalStack.length - 1];
		if (currentState.hasElse) {
			throw new WgslPlusError(
				'Multiple #else directives for the same conditional',
				location,
			);
		}
		currentState.hasElse = true;
		if (!currentState.hasBeenTrue) {
			const parentIncluding =
				ctx.conditionalStack.length > 1
					? ctx.conditionalStack[ctx.conditionalStack.length - 2].including
					: true;
			currentState.including = parentIncluding;
			currentState.hasBeenTrue = true;
		} else {
			currentState.including = false;
		}
		return;
	}

	if (endifMatch) {
		if (ctx.conditionalStack.length === 0) {
			throw new WgslPlusError('Unexpected #endif without matching #if', location);
		}
		ctx.conditionalStack.pop();
	}
}

function walkLinkedFile(filePath: string, ctx: LinkContext): void {
	const absolutePath = path.resolve(filePath);

	// Active include stack: re-entering a file still being linked is a cycle.
	if (ctx.processing.has(absolutePath)) {
		throw new WgslPlusError(
			`Circular dependency detected: ${formatCycleChain(ctx.processingStack, absolutePath)}`,
			{
				file: absolutePath,
			},
		);
	}

	// Include-once: a file already expanded in an active branch is not emitted again.
	if (ctx.included.has(absolutePath)) {
		return;
	}

	if (!fs.existsSync(absolutePath)) {
		throw new WgslPlusError(`File not found: ${absolutePath}`, {
			file: absolutePath,
		});
	}

	ctx.processing.add(absolutePath);
	ctx.processingStack.push(absolutePath);
	ctx.included.add(absolutePath);

	const content = fs.readFileSync(absolutePath, 'utf-8');
	const lines = splitLines(content);
	let blockDepth = 0;

	for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex];
		const lineNumber = lineIndex + 1;
		const location = { file: absolutePath, line: lineNumber };
		const { depth, directive } = scanDirectiveLine(line, blockDepth);
		blockDepth = depth;

		if (directive !== null) {
			const includeMatch = directive.match(INCLUDE_PATTERN);
			if (includeMatch) {
				// Inactive branches do not expand or mark includes (C-like behavior).
				if (!isCurrentlyIncluding(ctx.conditionalStack)) {
					continue;
				}

				const relativePath = resolveIncludePath(absolutePath, includeMatch[1]);

				if (ctx.processing.has(relativePath)) {
					throw new WgslPlusError(
						`Circular dependency detected: ${formatCycleChain(ctx.processingStack, relativePath)}`,
						location,
					);
				}

				if (ctx.included.has(relativePath)) {
					continue;
				}

				if (!fs.existsSync(relativePath)) {
					throw new WgslPlusError(
						`Linked file not found: ${includeMatch[1]} in ${absolutePath}`,
						location,
					);
				}

				walkLinkedFile(relativePath, ctx);
				continue;
			}

			// Track conditionals / defines for include activity, but still emit the
			// directive so the preprocessor can expand macros and strip branches.
			handleNonIncludeDirective(directive, ctx, location);
			emitLine(ctx, line, location);
			continue;
		}

		emitLine(ctx, line, location);
	}

	ctx.processingStack.pop();
	ctx.processing.delete(absolutePath);
}

function createLinkContext(): LinkContext {
	return {
		processing: new Set<string>(),
		processingStack: [],
		included: new Set<string>(),
		includedLines: [],
		origins: [],
		defines: new Map<string, Macro>(),
		conditionalStack: [],
	};
}

/**
 * Unconditionally discover every `#include` target (active and inactive) for
 * overwrite protection. Stays linear via `visited`, records missing paths, and
 * never throws on cycles or absent files — linking still enforces those errors.
 */
function collectReferencedSources(
	filePath: string,
	visited: Set<string>,
	referenced: Set<string>,
): void {
	const absolutePath = path.resolve(filePath);
	if (visited.has(absolutePath)) {
		return;
	}
	visited.add(absolutePath);
	referenced.add(absolutePath);

	// Non-files (e.g. directories) stay in `referenced` for overwrite protection
	// but cannot be scanned for transitive includes. Missing paths are skipped.
	// Unreadable paths must fail closed: existsSync treats EACCES like absence,
	// so use statSync and only treat ENOENT/ENOTDIR as "not found".
	let content: string;
	try {
		const stats = fs.statSync(absolutePath);
		if (!stats.isFile()) {
			return;
		}
		content = fs.readFileSync(absolutePath, 'utf-8');
	} catch (error) {
		const code = (error as NodeJS.ErrnoException)?.code;
		if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') {
			return;
		}
		const reason = error instanceof Error ? error.message : String(error);
		throw new Error(
			`Unable to read included source for overwrite protection: ${absolutePath} (${reason})`,
		);
	}

	const lines = splitLines(content);
	let blockDepth = 0;

	for (const line of lines) {
		const { depth, directive } = scanDirectiveLine(line, blockDepth);
		blockDepth = depth;
		if (directive === null) {
			continue;
		}
		const includeMatch = directive.match(INCLUDE_PATTERN);
		if (!includeMatch) {
			continue;
		}
		const targetPath = resolveIncludePath(absolutePath, includeMatch[1]);
		referenced.add(targetPath);
		collectReferencedSources(targetPath, visited, referenced);
	}
}

/**
 * Collect absolute paths of every source file referenced by linking
 * (top-level inputs and all transitively `#include`d files, including those
 * only mentioned inside inactive conditional branches).
 */
export function collectLinkedSources(importFiles: string[]): Set<string> {
	const visited = new Set<string>();
	const referenced = new Set<string>();
	for (const importFile of importFiles) {
		collectReferencedSources(importFile, visited, referenced);
	}
	return referenced;
}

/**
 * Link WGSL files and return both flattened source and per-line origins.
 *
 * `#include` is expanded only inside active conditional branches. Include-once
 * applies to those active expansions, so diamond / repeated graphs stay linear
 * while `#if 0` / `#else` graphs still see the active copy.
 */
export function linkWithOrigins(importFiles: string[]): LinkResult {
	const ctx = createLinkContext();
	for (const importFile of importFiles) {
		walkLinkedFile(importFile, ctx);
	}
	if (ctx.conditionalStack.length > 0) {
		throw new WgslPlusError(
			'Unmatched #if, #ifdef, or #ifndef',
			ctx.conditionalStack[0].origin,
		);
	}
	return {
		code: ctx.includedLines.join('\n'),
		origins: ctx.origins,
	};
}

// Process WGSL files, resolving `#include` directives recursively
export default function link(importFiles: string[]): string {
	return linkWithOrigins(importFiles).code;
}
