export type BrowserOutputFormat = 'wgsl' | 'js' | 'ts';
export type BrowserExportType = 'esm' | 'commonjs';

/**
 * Escapes template-literal special sequences in the exact order used by
 * `src/tools/generate-output.ts` so JS/TS template wrappers round-trip cleanly.
 */
export function escapeTemplateLiteral(content: string): string {
	return content
		.replace(/\\/g, '\\\\')
		.replace(/`/g, '\\`')
		.replace(/\${/g, '\\${');
}

function extractVirtualExtension(outputPath: string): string {
	const normalized = outputPath.replace(/\\/g, '/');
	let end = normalized.length;
	while (end > 0 && normalized.charCodeAt(end - 1) === 47) {
		end--;
	}
	const trimmed = normalized.slice(0, end);
	const lastSlash = trimmed.lastIndexOf('/');
	const basename = lastSlash === -1 ? trimmed : trimmed.slice(lastSlash + 1);
	if (basename === '.' || basename === '..') {
		return '';
	}
	const dotIndex = basename.lastIndexOf('.');
	return dotIndex > 0 ? basename.slice(dotIndex) : '';
}

/**
 * Wraps preprocessed WGSL for the requested browser output format, mirroring
 * `compile()` format/`exportType` validation and `generateOutput()` formatting.
 */
export function wrapOutput(
	content: string,
	format: BrowserOutputFormat,
	exportType?: BrowserExportType,
): string {
	if (format === 'wgsl') {
		if (exportType !== undefined) {
			throw new Error('Export type should not be specified for non-js outputs');
		}
		return content;
	}

	if (format === 'ts') {
		if (exportType !== undefined) {
			throw new Error('Export type should not be specified for non-js outputs');
		}
		return `export default \`${escapeTemplateLiteral(content)}\`;`;
	}

	if (format === 'js') {
		const resolved = exportType === undefined ? 'esm' : exportType;
		if (resolved === 'esm') {
			return `export default \`${escapeTemplateLiteral(content)}\`;`;
		}
		if (resolved === 'commonjs') {
			return `module.exports = \`${escapeTemplateLiteral(content)}\`;`;
		}
		throw new Error(
			`Invalid export type: ${String(resolved)}. Must be 'esm' or 'commonjs'`,
		);
	}

	throw new Error(
		`Unsupported output format: ${String(format)}. Must be 'wgsl', 'js', or 'ts'`,
	);
}

/**
 * Pure browser mirror of `src/tools/generate-output.ts` without Node `path`.
 */
export function generateOutputInBrowser(
	outputPath: string,
	content: string,
	exportType?: string,
): string {
	const ext = extractVirtualExtension(outputPath);

	if (ext === '.wgsl') {
		return content;
	}

	if (ext === '.ts') {
		return `export default \`${escapeTemplateLiteral(content)}\`;`;
	}

	if (ext === '.js') {
		const resolved = exportType ? exportType : 'esm';
		if (resolved === 'esm') {
			return `export default \`${escapeTemplateLiteral(content)}\`;`;
		}
		if (resolved === 'commonjs') {
			return `module.exports = \`${escapeTemplateLiteral(content)}\`;`;
		}
		throw new Error(
			`Invalid export type: ${resolved}. Must be 'esm' or 'commonjs'`,
		);
	}

	throw new Error(
		`Unsupported output extension: ${ext}. Must be .wgsl, .js, or .ts`,
	);
}

export default wrapOutput;
