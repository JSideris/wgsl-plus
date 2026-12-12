import { Macro } from './types';
import { processConditionals } from './conditional-processor';
import { SourceOrigin, originsForCode, splitLines } from '../../source-origin';

export type PreprocessResult = {
	code: string;
	origins: SourceOrigin[];
};

/**
 * Preprocesses WGSL code, handling C-like preprocessor directives:
 * #define, #undef, #if, #ifdef, #ifndef, #elif, #else, and #endif
 *
 * When `origins` is provided, the returned origins map each output line back to
 * its original source location (surviving `#if` stripping and blank-line cleanup).
 */
export function preprocessWgslWithOrigins(
	code: string,
	origins?: SourceOrigin[],
): PreprocessResult {
	// Map to store defined macros
	const defines: Map<string, Macro> = new Map();

	// Split code into lines for preprocessing (same rules as the tokenizer)
	const lines = splitLines(code);
	const inputOrigins = origins ?? originsForCode(code);
	const conditionalOrigins: SourceOrigin[] = [];

	// Process conditionals and directives
	const resultLines = processConditionals(lines, defines, inputOrigins, conditionalOrigins);

	// Clean up excessive empty lines while preserving origin mapping
	const cleanedLines: string[] = [];
	const cleanedOrigins: SourceOrigin[] = [];
	let previousLineEmpty = false;

	for (let i = 0; i < resultLines.length; i++) {
		const line = resultLines[i];
		const isLineEmpty = line.trim() === '';

		// Skip consecutive empty lines
		if (isLineEmpty && previousLineEmpty) {
			continue;
		}

		cleanedLines.push(line);
		cleanedOrigins.push(conditionalOrigins[i] ?? { line: i + 1 });
		previousLineEmpty = isLineEmpty;
	}

	// Remove trailing empty lines
	while (cleanedLines.length > 0 && cleanedLines[cleanedLines.length - 1].trim() === '') {
		cleanedLines.pop();
		cleanedOrigins.pop();
	}

	return {
		code: cleanedLines.join('\n'),
		origins: cleanedOrigins,
	};
}

/**
 * Preprocesses WGSL code, handling C-like preprocessor directives:
 * #define, #undef, #if, #ifdef, #ifndef, #elif, #else, and #endif
 *
 * @param code The WGSL source code
 * @returns The preprocessed WGSL code
 */
export default function preprocessWgsl(code: string): string {
	return preprocessWgslWithOrigins(code).code;
}
