import * as fs from 'fs';
import * as path from 'path';
import prettify from './tools/prettify';
import minify from './tools/minify';
import obfuscate from './tools/obfuscation/obfuscate';
import { collectLinkedSources, linkWithOrigins } from './tools/link';
import generateOutput from './tools/generate-output';
import { preprocessWgslWithOrigins } from './tools/preprocessing/preprocess-wgsl';
import { SourceOrigin, splitLines } from './source-origin';

export type ExportType = 'esm' | 'commonjs';
export type OutputFormat = 'wgsl' | 'js' | 'ts';

export interface CompileOptions {
	/** One or more `.wgsl` input file paths. */
	input: string | string[];
	/** Optional output file path (`.wgsl`, `.js`, or `.ts`). When set, the result is written to disk. */
	output?: string;
	/** In-memory output format when `output` is omitted. Defaults to `wgsl`. */
	format?: OutputFormat;
	/** Export style for JavaScript output. Defaults to `esm`. */
	exportType?: ExportType;
	/** Minify the linked and preprocessed WGSL. */
	minify?: boolean;
	/** Prettify the linked and preprocessed WGSL. */
	prettify?: boolean;
	/** Obfuscate identifiers in the linked and preprocessed WGSL. */
	obfuscate?: boolean;
}

export interface CompileResult {
	/** Generated source (raw WGSL, or a JS/TS wrapper string). */
	code: string;
	/** Absolute path written when `output` was provided. */
	outputPath?: string;
}

/**
 * Removes #binding / #entrypoint directives from WGSL code, preserving origins.
 */
function removeBindingDirectives(
	code: string,
	origins: SourceOrigin[],
): { code: string; origins: SourceOrigin[] } {
	const lines = splitLines(code);
	const filteredLines: string[] = [];
	const filteredOrigins: SourceOrigin[] = [];

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (
			!/^\s*#binding\s+"[^"]+"\s*(\/\/.*)?$/.test(line)
			&& !/^\s*#entrypoint\s+"[^"]+"\s*(\/\/.*)?$/.test(line)
		) {
			filteredLines.push(line);
			filteredOrigins.push(origins[i] ?? { line: i + 1 });
		}
	}

	return {
		code: filteredLines.join('\n'),
		origins: filteredOrigins,
	};
}

function normalizeInputs(input: string | string[]): string[] {
	return Array.isArray(input) ? input : [input];
}

function extensionForFormat(format: OutputFormat): string {
	return `.${format}`;
}

function formatFromExtension(ext: string): OutputFormat {
	if (ext === '.wgsl') return 'wgsl';
	if (ext === '.js') return 'js';
	if (ext === '.ts') return 'ts';
	throw new Error(`Output file must be .wgsl, .js, or .ts: ${ext}`);
}

/**
 * True when both paths name the same file identity (same path, symlink target,
 * or hard link), so writing through `candidate` would mutate `source`.
 */
function filesAreSameIdentity(source: string, candidate: string): boolean {
	const resolvedSource = path.resolve(source);
	const resolvedCandidate = path.resolve(candidate);
	if (resolvedSource === resolvedCandidate) {
		return true;
	}

	try {
		if (fs.realpathSync(resolvedSource) === fs.realpathSync(resolvedCandidate)) {
			return true;
		}
	} catch {
		// ENOENT or other resolve failures — fall through to inode comparison.
	}

	try {
		const sourceStat = fs.statSync(resolvedSource);
		const candidateStat = fs.statSync(resolvedCandidate);
		return sourceStat.dev === candidateStat.dev && sourceStat.ino === candidateStat.ino;
	} catch {
		// Output may not exist yet (ENOENT); path/realpath mismatch means safe.
		return false;
	}
}

function outputTargetsSourceFile(outputPath: string, sourceFiles: Set<string>): boolean {
	for (const source of sourceFiles) {
		if (filesAreSameIdentity(source, outputPath)) {
			return true;
		}
	}
	return false;
}

/**
 * Compile one or more WGSL-Plus sources: link includes, preprocess macros /
 * conditionals, optionally transform, then emit WGSL / JS / TS.
 */
export function compile(options: CompileOptions): CompileResult {
	const importFiles = normalizeInputs(options.input);
	if (importFiles.length === 0) {
		throw new Error('At least one input file is required');
	}

	for (const file of importFiles) {
		if (!fs.existsSync(file)) {
			throw new Error(`Import file not found: ${file}`);
		}
		if (path.extname(file) !== '.wgsl') {
			throw new Error(`Import file must be .wgsl: ${file}`);
		}
	}

	const transformFlags = ['obfuscate', 'minify', 'prettify'] as const;
	const usedTransformFlags = transformFlags.filter(flag => options[flag]);
	if (usedTransformFlags.length > 1) {
		throw new Error(`Only one of obfuscate, minify, prettify can be used`);
	}

	let outputPath: string | undefined;
	let format: OutputFormat = options.format ?? 'wgsl';
	let exportType = options.exportType;

	if (options.output) {
		outputPath = path.resolve(options.output);
		const outputExt = path.extname(outputPath);
		if (!['.wgsl', '.js', '.ts'].includes(outputExt)) {
			throw new Error(`Output file must be .wgsl, .js, or .ts: ${options.output}`);
		}

		const sourceFiles = collectLinkedSources(importFiles);
		if (outputTargetsSourceFile(outputPath, sourceFiles)) {
			throw new Error(`Output file cannot be one of the import or included files: ${options.output}`);
		}

		format = formatFromExtension(outputExt);
	}

	if (format === 'js') {
		if (!exportType) {
			exportType = 'esm';
		}
		if (!['esm', 'commonjs'].includes(exportType)) {
			throw new Error(`Invalid export type: ${exportType}. Must be 'esm' or 'commonjs'`);
		}
	} else if (exportType) {
		throw new Error('Export type should not be specified for non-js outputs');
	}

	const linked = linkWithOrigins(importFiles);
	const preprocessed = preprocessWgslWithOrigins(linked.code, linked.origins);
	let outputContent = preprocessed.code;
	let origins = preprocessed.origins;

	if (!options.obfuscate) {
		const stripped = removeBindingDirectives(outputContent, origins);
		outputContent = stripped.code;
		origins = stripped.origins;
	}

	if (options.prettify) outputContent = prettify(outputContent, origins);
	else if (options.minify) outputContent = minify(outputContent, origins);
	else if (options.obfuscate) outputContent = obfuscate(outputContent, origins);

	const syntheticOutputPath = outputPath ?? `output${extensionForFormat(format)}`;
	const code = generateOutput(syntheticOutputPath, outputContent, exportType);

	if (outputPath) {
		const outputDir = path.dirname(outputPath);
		fs.mkdirSync(outputDir, { recursive: true });
		fs.writeFileSync(outputPath, code);
		return { code, outputPath };
	}

	return { code };
}
