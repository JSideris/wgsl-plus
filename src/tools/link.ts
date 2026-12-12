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
	visited: Set<string>,
	includedLines: string[],
	origins: SourceOrigin[],
): void {
	const absolutePath = path.resolve(filePath);

	if (processing.has(absolutePath)) {
		throw new WgslPlusError(`Circular dependency detected: ${absolutePath}`, {
			file: absolutePath,
		});
	}

	if (!fs.existsSync(absolutePath)) {
		throw new WgslPlusError(`File not found: ${absolutePath}`, {
			file: absolutePath,
		});
	}

	processing.add(absolutePath);
	visited.add(absolutePath);

	const content = fs.readFileSync(absolutePath, 'utf-8');
	const lines = splitLines(content);
	let blockDepth = 0;

	for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex];
		const lineNumber = lineIndex + 1;
		const { depth, includePath } = scanLine(line, blockDepth);
		blockDepth = depth;

		if (includePath) {
			const relativePath = path.resolve(path.dirname(absolutePath), includePath);
			const includeLocation = { file: absolutePath, line: lineNumber };

			if (processing.has(relativePath)) {
				throw new WgslPlusError(
					`Circular dependency detected: ${relativePath}`,
					includeLocation,
				);
			}

			if (!fs.existsSync(relativePath)) {
				throw new WgslPlusError(
					`Linked file not found: ${includePath} in ${absolutePath}`,
					includeLocation,
				);
			}

			walkLinkedFile(relativePath, processing, visited, includedLines, origins);
		} else {
			includedLines.push(line);
			origins.push({ file: absolutePath, line: lineNumber });
		}
	}

	processing.delete(absolutePath);
}

/**
 * Collect absolute paths of every source file touched by linking
 * (top-level inputs and all transitively `#include`d files).
 */
export function collectLinkedSources(importFiles: string[]): Set<string> {
	const processing = new Set<string>();
	const visited = new Set<string>();
	const includedLines: string[] = [];
	const origins: SourceOrigin[] = [];
	for (const importFile of importFiles) {
		walkLinkedFile(importFile, processing, visited, includedLines, origins);
	}
	return visited;
}

/**
 * Link WGSL files and return both flattened source and per-line origins.
 */
export function linkWithOrigins(importFiles: string[]): LinkResult {
	const processing = new Set<string>();
	const visited = new Set<string>();
	const includedLines: string[] = [];
	const origins: SourceOrigin[] = [];
	for (const importFile of importFiles) {
		walkLinkedFile(importFile, processing, visited, includedLines, origins);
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
