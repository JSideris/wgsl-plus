import { WgslPlusError } from '../../src/error';
import { splitLines, type SourceOrigin } from '../../src/source-origin';
import { evaluateExpression, stripPreprocessorComments } from '../../src/tools/preprocessing/evaluator';
import { expandMacros } from '../../src/tools/preprocessing/macro-expander';
import type { ConditionalState, Macro } from '../../src/tools/preprocessing/types';

const INCLUDE_PATTERN = /^#include\s+"(.+)"\s*$/;

export type VirtualFixtureFiles =
	| ReadonlyMap<string, string>
	| Record<string, string>;

export type BrowserLinkResult = {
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
 * Normalize a virtual file path without Node `path`: converts backslashes to
 * forward slashes, collapses `.` and `..` segments, and clamps `..` at `/` for
 * rooted paths while preserving leading `..` on relative paths.
 */
export function normalizeVirtualPath(rawPath: string): string {
	const normalized = rawPath.replace(/\\/g, '/');
	const isRooted = normalized.startsWith('/');
	const parts = normalized.split('/');
	const segments: string[] = [];

	for (let i = 0; i < parts.length; i++) {
		const part = parts[i];
		if (part === '' || part === '.') {
			continue;
		}
		if (part === '..') {
			if (segments.length > 0 && segments[segments.length - 1] !== '..') {
				segments.pop();
			} else if (!isRooted) {
				segments.push('..');
			}
			continue;
		}
		segments.push(part);
	}

	const joined = segments.join('/');
	if (isRooted) {
		return joined.length > 0 ? '/' + joined : '/';
	}
	return joined;
}

function virtualDirname(normalizedPath: string): string {
	const lastSlash = normalizedPath.lastIndexOf('/');
	if (lastSlash === -1) {
		return '';
	}
	if (lastSlash === 0) {
		return '/';
	}
	return normalizedPath.slice(0, lastSlash);
}

function virtualBasename(normalizedPath: string): string {
	const lastSlash = normalizedPath.lastIndexOf('/');
	return lastSlash === -1 ? normalizedPath : normalizedPath.slice(lastSlash + 1);
}

/**
 * Resolve an `#include` path relative to `fromFile` in the virtual filesystem,
 * collapsing `./x`, `sub/../x`, and `\` vs `/` spellings to the same canonical key.
 */
export function resolveVirtualIncludePath(fromFile: string, includePath: string): string {
	const normalizedInclude = includePath.replace(/\\/g, '/');
	if (normalizedInclude.startsWith('/')) {
		return normalizeVirtualPath(normalizedInclude);
	}
	const dir = virtualDirname(normalizeVirtualPath(fromFile));
	if (dir === '') {
		return normalizeVirtualPath(normalizedInclude);
	}
	if (dir === '/') {
		return normalizeVirtualPath('/' + normalizedInclude);
	}
	return normalizeVirtualPath(dir + '/' + normalizedInclude);
}

function toNormalizedFileMap(files: VirtualFixtureFiles): Map<string, string> {
	const map = new Map<string, string>();
	if (
		files instanceof Map ||
		(typeof (files as ReadonlyMap<string, string>).forEach === 'function' &&
			typeof (files as ReadonlyMap<string, string>).get === 'function')
	) {
		(files as ReadonlyMap<string, string>).forEach((content, key) => {
			map.set(normalizeVirtualPath(key), content);
		});
		return map;
	}

	const record = files as Record<string, string>;
	const keys = Object.keys(record);
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		map.set(normalizeVirtualPath(key), record[key]);
	}
	return map;
}

function formatCycleChain(stack: string[], nextPath: string): string {
	return [...stack, nextPath].map((entry) => virtualBasename(entry)).join(' -> ');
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

function applyDefine(
	directiveLine: string,
	defines: Map<string, Macro>,
	location: SourceOrigin,
): void {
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
 * The linker leaves directives in the output for the preprocessor; only
 * `#include` is consumed during linking.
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

function walkLinkedFile(
	filePath: string,
	fileMap: Map<string, string>,
	ctx: LinkContext,
): void {
	const canonicalPath = normalizeVirtualPath(filePath);

	// Active include stack: re-entering a file still being linked is a cycle.
	if (ctx.processing.has(canonicalPath)) {
		throw new WgslPlusError(
			`Circular dependency detected: ${formatCycleChain(ctx.processingStack, canonicalPath)}`,
			{
				file: canonicalPath,
			},
		);
	}

	// Include-once: a file already expanded in an active branch is not emitted again.
	if (ctx.included.has(canonicalPath)) {
		return;
	}

	if (!fileMap.has(canonicalPath)) {
		throw new WgslPlusError(`File not found: ${canonicalPath}`, {
			file: canonicalPath,
		});
	}

	ctx.processing.add(canonicalPath);
	ctx.processingStack.push(canonicalPath);
	ctx.included.add(canonicalPath);

	const content = fileMap.get(canonicalPath)!;
	const lines = splitLines(content);
	let blockDepth = 0;

	for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex];
		const lineNumber = lineIndex + 1;
		const location: SourceOrigin = { file: canonicalPath, line: lineNumber };
		const { depth, directive } = scanDirectiveLine(line, blockDepth);
		blockDepth = depth;

		if (directive !== null) {
			const includeMatch = directive.match(INCLUDE_PATTERN);
			if (includeMatch) {
				// Inactive branches do not expand or mark includes (C-like behavior).
				if (!isCurrentlyIncluding(ctx.conditionalStack)) {
					continue;
				}

				const targetPath = resolveVirtualIncludePath(canonicalPath, includeMatch[1]);

				if (ctx.processing.has(targetPath)) {
					throw new WgslPlusError(
						`Circular dependency detected: ${formatCycleChain(ctx.processingStack, targetPath)}`,
						location,
					);
				}

				if (ctx.included.has(targetPath)) {
					continue;
				}

				if (!fileMap.has(targetPath)) {
					throw new WgslPlusError(
						`Linked file not found: ${includeMatch[1]} in ${canonicalPath}`,
						location,
					);
				}

				walkLinkedFile(targetPath, fileMap, ctx);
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
	ctx.processing.delete(canonicalPath);
}

/**
 * Link virtual WGSL files in memory and return both flattened source and per-line origins.
 *
 * `#include` is expanded only inside active conditional branches. Include-once
 * applies to those active expansions, so diamond / repeated graphs stay linear
 * while `#if 0` / `#else` graphs still see the active copy.
 */
export function linkInMemoryWithOrigins(
	files: VirtualFixtureFiles,
	entryFiles: string | readonly string[],
): BrowserLinkResult {
	const fileMap = toNormalizedFileMap(files);
	const entries = typeof entryFiles === 'string' ? [entryFiles] : entryFiles;
	const ctx = createLinkContext();

	for (let i = 0; i < entries.length; i++) {
		walkLinkedFile(entries[i], fileMap, ctx);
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

/**
 * Link virtual WGSL files in memory, resolving `#include` directives recursively.
 */
export function linkInMemory(
	files: VirtualFixtureFiles,
	entryFiles: string | readonly string[],
): string {
	return linkInMemoryWithOrigins(files, entryFiles).code;
}

export default linkInMemory;
