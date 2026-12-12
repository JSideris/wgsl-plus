import path from "path";
import * as fs from 'fs';
import { WgslPlusError } from '../error';
import { SourceOrigin, splitLines } from '../source-origin';

const INCLUDE_PATTERN = /^#include\s+"(.+)"\s*$/;

export type LinkResult = {
	code: string;
	origins: SourceOrigin[];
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

/**
 * Scan a single line for nested block-comment depth changes and a genuine
 * `#include` directive (outside comments). WGSL block comments nest.
 */
function scanLine(
	line: string,
	blockDepth: number,
): { depth: number; includePath: string | null } {
	let depth = blockDepth;
	let index = 0;
	// A line that begins inside a block comment already has non-directive content
	// in the logical shader stream (the open comment), so `#include` later on the
	// same line after `*/` is not a line-leading preprocessor directive.
	let onlyWhitespace = blockDepth === 0;
	let includePath: string | null = null;

	while (index < line.length) {
		if (depth > 0) {
			if (line.startsWith('/*', index)) {
				depth += 1;
				index += 2;
				continue;
			}
			if (line.startsWith('*/', index)) {
				depth -= 1;
				// Comment terminators are non-whitespace line content, so a
				// later `#include` on this line is not a line-leading directive.
				onlyWhitespace = false;
				index += 2;
				continue;
			}
			index += 1;
			continue;
		}

		if (line.startsWith('//', index)) {
			break;
		}

		if (line.startsWith('/*', index)) {
			depth = 1;
			onlyWhitespace = false;
			index += 2;
			continue;
		}

		const ch = line[index];
		if (onlyWhitespace && /\s/.test(ch)) {
			index += 1;
			continue;
		}

		if (onlyWhitespace && ch === '#') {
			const match = line.slice(index).match(INCLUDE_PATTERN);
			if (match) {
				includePath = match[1];
				break;
			}
		}

		onlyWhitespace = false;
		index += 1;
	}

	return { depth, includePath };
}

function walkLinkedFile(
	filePath: string,
	processing: Set<string>,
	processingStack: string[],
	included: Set<string>,
	includedLines: string[],
	origins: SourceOrigin[],
	guards?: { files: Map<string, number>; lines: number[] },
): void {
	const absolutePath = path.resolve(filePath);

	// Active include stack: re-entering a file still being linked is a cycle.
	if (processing.has(absolutePath)) {
		throw new WgslPlusError(
			`Circular dependency detected: ${formatCycleChain(processingStack, absolutePath)}`,
			{
				file: absolutePath,
			},
		);
	}

	// Include-once: a completed file is not emitted again (diamond / repeats).
	if (!guards && included.has(absolutePath)) {
		return;
	}

	if (!fs.existsSync(absolutePath)) {
		throw new WgslPlusError(`File not found: ${absolutePath}`, {
			file: absolutePath,
		});
	}

	processing.add(absolutePath);
	processingStack.push(absolutePath);
	included.add(absolutePath);
	if (guards) {
		if (!guards.files.has(absolutePath)) guards.files.set(absolutePath, guards.files.size);
		const guard = guards.files.get(absolutePath)!;
		guards.lines.push(includedLines.length, includedLines.length + 1);
		includedLines.push(`#ifndef __WGSL_PLUS_INCLUDE_GUARD_${guard}`, `#define __WGSL_PLUS_INCLUDE_GUARD_${guard}`);
		origins.push({ file: absolutePath, line: 1 }, { file: absolutePath, line: 1 });
	}

	const content = fs.readFileSync(absolutePath, 'utf-8');
	const lines = splitLines(content);
	let blockDepth = 0;

	for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex];
		const lineNumber = lineIndex + 1;
		const { depth, includePath } = scanLine(line, blockDepth);
		blockDepth = depth;

		if (includePath) {
			const relativePath = resolveIncludePath(absolutePath, includePath);
			const includeLocation = { file: absolutePath, line: lineNumber };

			if (processing.has(relativePath)) {
				throw new WgslPlusError(
					`Circular dependency detected: ${formatCycleChain(processingStack, relativePath)}`,
					includeLocation,
				);
			}

			// Already-included files are skipped without re-reading; existence was
			// proven on the first inclusion.
			if (!guards && included.has(relativePath)) {
				continue;
			}

			if (!fs.existsSync(relativePath)) {
				throw new WgslPlusError(
					`Linked file not found: ${includePath} in ${absolutePath}`,
					includeLocation,
				);
			}

			walkLinkedFile(
				relativePath,
				processing,
				processingStack,
				included,
				includedLines,
				origins,
				guards,
			);
		} else {
			includedLines.push(line);
			origins.push({ file: absolutePath, line: lineNumber });
		}
	}

	if (guards) {
		includedLines.push('#endif');
		origins.push({ file: absolutePath, line: lines.length });
	}

	processingStack.pop();
	processing.delete(absolutePath);
}

/**
 * Collect absolute paths of every source file touched by linking
 * (top-level inputs and all transitively `#include`d files).
 */
export function collectLinkedSources(importFiles: string[]): Set<string> {
	const processing = new Set<string>();
	const processingStack: string[] = [];
	const included = new Set<string>();
	const includedLines: string[] = [];
	const origins: SourceOrigin[] = [];
	for (const importFile of importFiles) {
		walkLinkedFile(
			importFile,
			processing,
			processingStack,
			included,
			includedLines,
			origins,
		);
	}
	return included;
}

/**
 * Link WGSL files and return both flattened source and per-line origins.
 */
export function linkWithOrigins(importFiles: string[]): LinkResult {
	const processing = new Set<string>();
	const processingStack: string[] = [];
	const included = new Set<string>();
	const includedLines: string[] = [];
	const origins: SourceOrigin[] = [];
	for (const importFile of importFiles) {
		walkLinkedFile(
			importFile,
			processing,
			processingStack,
			included,
			includedLines,
			origins,
		);
	}
	// Conditional branches are evaluated after linking. Emit guards for every
	// occurrence so that only an occurrence in an active branch consumes it.
	if (includedLines.some((line) => /^\s*#(?:if|ifdef|ifndef)\b/.test(line))) {
		const guardedLines: string[] = [];
		const guardedOrigins: SourceOrigin[] = [];
		const guards = { files: new Map<string, number>(), lines: [] as number[] };
		for (const importFile of importFiles) {
			walkLinkedFile(importFile, new Set(), [], new Set(), guardedLines, guardedOrigins, guards);
		}
		// Pick a prefix absent from the source so generated macros cannot collide
		// with user macros or identifiers.
		let prefix = '__WGSL_PLUS_INCLUDE_GUARD_';
		const guardLines = new Set(guards.lines);
		const source = guardedLines.filter((_, i) => !guardLines.has(i)).join('\n');
		while (source.includes(prefix)) prefix += '_';
		return {
			code: guardedLines.map((line, i) => guardLines.has(i) ? line.replace('__WGSL_PLUS_INCLUDE_GUARD_', prefix) : line).join('\n'),
			origins: guardedOrigins,
		};
	}
	return {
		code: includedLines.join('\n'),
		origins,
	};
}

// Process WGSL files, resolving `#include` directives recursively
export default function link(importFiles: string[]): string {
	return linkWithOrigins(importFiles).code;
}
