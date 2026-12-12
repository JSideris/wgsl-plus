/**
 * Origin of a single line in flattened / preprocessed WGSL source.
 * `line` is 1-based in the original file (or in the standalone string).
 */
export type SourceOrigin = {
	file?: string;
	line: number;
	columnsUnmapped?: boolean;
};

/**
 * Split source into lines using the same newline rules as the tokenizer:
 * `\r\n`, bare `\r`, and `\n` all count as line breaks.
 */
export function splitLines(code: string): string[] {
	return code.split(/\r\n|\r|\n/);
}

/**
 * Convert a character offset in `code` to 1-based line and column.
 * Treats `\r\n`, `\n`, and bare `\r` as line breaks without double-counting CRLF.
 */
export function offsetToLineColumn(code: string, offset: number): { line: number; column: number } {
	let line = 1;
	let column = 1;

	for (let i = 0; i < offset && i < code.length; i++) {
		const ch = code[i];
		if (ch === '\r') {
			line += 1;
			column = 1;
			if (i + 1 < offset && code[i + 1] === '\n') {
				i += 1;
			}
		} else if (ch === '\n') {
			line += 1;
			column = 1;
		} else {
			column += 1;
		}
	}

	return { line, column };
}

/**
 * Build default per-line origins for a raw string (no file path).
 */
export function originsForCode(code: string): SourceOrigin[] {
	const lines = splitLines(code);
	return lines.map((_, index) => ({ line: index + 1 }));
}

/**
 * Resolve the original location for a 1-based line in the current buffer.
 */
export function resolveOrigin(
	origins: SourceOrigin[] | undefined,
	lineInBuffer: number,
	column?: number,
): SourceOrigin & { column?: number } {
	const origin = origins?.[lineInBuffer - 1];
	return {
		file: origin?.file,
		line: origin?.line ?? lineInBuffer,
		...(column !== undefined && !origin?.columnsUnmapped ? { column } : {}),
	};
}
