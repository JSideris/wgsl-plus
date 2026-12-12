import path from "path";
import * as fs from 'fs';

const INCLUDE_PATTERN = /^#include\s+"(.+)"\s*$/;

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
): void {
	const absolutePath = path.resolve(filePath);

	if (processing.has(absolutePath)) {
		throw new Error(`Circular dependency detected: ${absolutePath}`);
	}

	if (!fs.existsSync(absolutePath)) {
		throw new Error(`File not found: ${absolutePath}`);
	}

	processing.add(absolutePath);
	visited.add(absolutePath);

	const content = fs.readFileSync(absolutePath, 'utf-8');
	const lines = content.split('\n');
	let blockDepth = 0;

	for (const line of lines) {
		const { depth, includePath } = scanLine(line, blockDepth);
		blockDepth = depth;

		if (includePath) {
			const relativePath = path.resolve(path.dirname(absolutePath), includePath);
			if (!fs.existsSync(relativePath)) {
				throw new Error(`Linked file not found: ${includePath} in ${absolutePath}`);
			}
			walkLinkedFile(relativePath, processing, visited, includedLines);
		} else {
			includedLines.push(line);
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
	for (const importFile of importFiles) {
		walkLinkedFile(importFile, processing, visited, includedLines);
	}
	return visited;
}

// Process WGSL files, resolving `#include` directives recursively
export default function link(importFiles: string[]): string {
	const processing = new Set<string>();
	const visited = new Set<string>();
	const includedLines: string[] = [];
	for (const importFile of importFiles) {
		walkLinkedFile(importFile, processing, visited, includedLines);
	}
	return includedLines.join('\n');
}
