import { linkInMemory } from '../utils/browser-link';
import { wrapOutput } from '../utils/wrap-output';
import { escapeHtml } from '../utils/highlight';
import { WgslPlusError } from '../../src/error';
import { splitLines } from '../../src/source-origin';
import minify from '../../src/tools/minify';
import prettify from '../../src/tools/prettify';
import obfuscate from '../../src/tools/obfuscation/obfuscate';
import type {
	PreprocessFn,
	ShowcaseControlValues,
	ShowcaseDiagnostic,
	ShowcaseExample,
	ShowcaseRegistry,
	ShowcaseResolvedPlan,
	ShowcaseRouteResult,
	ShowcaseRunResult,
	ShowcaseTransform,
	TransformSizeEntry,
} from './types';

const BINDING_DIRECTIVE_PATTERN = /^\s*#binding\s+"[^"]+"\s*(\/\/.*)?$/;
const ENTRYPOINT_DIRECTIVE_PATTERN = /^\s*#entrypoint\s+"[^"]+"\s*(\/\/.*)?$/;
const MAIN_ENTRYPOINT_PATTERN = /\bfn\s+main\s*\(/;

const TRANSFORM_COMPARISON_SPECS: ReadonlyArray<{
	transform: ShowcaseTransform;
	label: string;
}> = [
	{ transform: 'none', label: 'None' },
	{ transform: 'minify', label: 'Minify' },
	{ transform: 'prettify', label: 'Prettify' },
	{ transform: 'obfuscate', label: 'Obfuscate' },
];

/**
 * Pure UTF-8 byte counter matching `Buffer.byteLength(text, 'utf8')` and
 * `TextEncoder` without Node or DOM globals.
 */
export function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let i = 0; i < text.length; i += 1) {
		const code = text.charCodeAt(i);
		if (code <= 0x7f) {
			bytes += 1;
		} else if (code <= 0x7ff) {
			bytes += 2;
		} else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
			const next = text.charCodeAt(i + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4;
				i += 1;
			} else {
				bytes += 3;
			}
		} else {
			bytes += 3;
		}
	}
	return bytes;
}

/**
 * Count logical lines using the same line-splitting rules as `src/source-origin.ts`.
 */
export function countLines(text: string): number {
	if (text.length === 0) {
		return 0;
	}
	return splitLines(text).length;
}

/**
 * Mirrors `removeBindingDirectives` in `src/compile.ts`, stripping `#binding`
 * and `#entrypoint` configuration directives when not obfuscating.
 */
export function stripShaderConfigDirectives(code: string): string {
	const lines = splitLines(code);
	const filtered: string[] = [];

	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];
		if (
			!BINDING_DIRECTIVE_PATTERN.test(line) &&
			!ENTRYPOINT_DIRECTIVE_PATTERN.test(line)
		) {
			filtered.push(line);
		}
	}

	return filtered.join('\n');
}

function cloneFixtureMap(
	source: Readonly<Record<string, string>>,
): Record<string, string> {
	const clone: Record<string, string> = {};
	const keys = Object.keys(source);
	for (let i = 0; i < keys.length; i += 1) {
		const key = keys[i];
		clone[key] = source[key];
	}
	return clone;
}

function cloneEntry(entry: string | readonly string[]): string | string[] {
	return Array.isArray(entry) ? entry.slice() : (entry as string);
}

/**
 * Allocate a fresh control-values record populated with each control's default.
 */
export function getDefaultControlValues(
	example: ShowcaseExample,
): ShowcaseControlValues {
	const defaults: ShowcaseControlValues = {};
	const controls = example.controls;
	if (!controls) {
		return defaults;
	}
	for (let i = 0; i < controls.length; i += 1) {
		const control = controls[i];
		defaults[control.id] = control.defaultValue;
	}
	return defaults;
}

/**
 * Resolve an example + optional control overrides into a fresh, immutable run plan.
 */
export function resolveExamplePlan(
	example: ShowcaseExample,
	values?: Readonly<ShowcaseControlValues>,
): ShowcaseResolvedPlan {
	const mergedValues = getDefaultControlValues(example);
	if (values) {
		const keys = Object.keys(values);
		for (let i = 0; i < keys.length; i += 1) {
			const key = keys[i];
			const value = values[key];
			if (value !== undefined) {
				mergedValues[key] = value;
			}
		}
	}

	const baseFixturesClone = cloneFixtureMap(example.fixtures);

	if (example.resolvePlan) {
		const resolved = example.resolvePlan(baseFixturesClone, mergedValues);
		return {
			fixtures: cloneFixtureMap(resolved.fixtures),
			entry: cloneEntry(resolved.entry),
			mode: resolved.mode,
			format: resolved.format,
			exportType: resolved.format === 'js' ? resolved.exportType : undefined,
			transform: resolved.transform,
		};
	}

	const format = example.defaultFormat ?? 'wgsl';
	return {
		fixtures: baseFixturesClone,
		entry: cloneEntry(example.entry),
		mode: example.mode,
		format,
		exportType: format === 'js' ? example.defaultExportType : undefined,
		transform: example.defaultTransform ?? 'none',
	};
}

function buildPipelineLabel(plan: ShowcaseResolvedPlan): string {
	const stages: string[] = [];

	if (plan.mode === 'preprocess') {
		stages.push('preprocessWgsl');
	} else {
		stages.push('linkInMemory', 'preprocessWgsl');
		if (plan.mode === 'compile-memory' && plan.transform !== 'none') {
			stages.push(plan.transform);
		}
	}

	if (plan.format === 'js') {
		stages.push(`wrapOutput(js/${plan.exportType ?? 'esm'})`);
	} else if (plan.format === 'ts') {
		stages.push('wrapOutput(ts)');
	}

	return stages.join(' → ');
}

function applyTransform(
	preprocessed: string,
	transform: ShowcaseTransform,
): string {
	if (transform === 'obfuscate') {
		return obfuscate(preprocessed);
	}
	const stripped = stripShaderConfigDirectives(preprocessed);
	if (transform === 'minify') {
		return minify(stripped);
	}
	if (transform === 'prettify') {
		return prettify(stripped);
	}
	return stripped;
}

function defaultNow(): number {
	return typeof performance !== 'undefined' &&
		typeof performance.now === 'function'
		? performance.now()
		: Date.now();
}

function toShowcaseDiagnostic(err: unknown): ShowcaseDiagnostic {
	if (err instanceof WgslPlusError) {
		return {
			name: err.name || 'WgslPlusError',
			message: err.message,
			...(err.file !== undefined ? { file: err.file } : {}),
			...(err.line !== undefined ? { line: err.line } : {}),
			...(err.column !== undefined ? { column: err.column } : {}),
			isWgslPlusError: true,
		};
	}
	if (err instanceof Error) {
		return {
			name: err.name || 'Error',
			message: err.message,
			isWgslPlusError: false,
		};
	}
	return {
		name: 'Error',
		message: String(err),
		isWgslPlusError: false,
	};
}

/**
 * Execute a showcase example purely in memory using `linkInMemory`, the injected
 * `preprocessFn`, optional browser-safe transform, and `wrapOutput`.
 */
export function runShowcaseExample(
	example: ShowcaseExample,
	values: Readonly<ShowcaseControlValues> | undefined,
	preprocessFn: PreprocessFn,
	nowFn?: () => number,
): ShowcaseRunResult {
	const plan = resolveExamplePlan(example, values);

	const fixtureKeys = Object.keys(plan.fixtures).sort();
	let inputBytes = 0;
	for (let i = 0; i < fixtureKeys.length; i += 1) {
		inputBytes += utf8ByteLength(plan.fixtures[fixtureKeys[i]]);
	}

	const pipelineLabel = buildPipelineLabel(plan);
	const now = nowFn ?? defaultNow;
	const started = now();

	const wrapForPlan = (wgsl: string): string =>
		wrapOutput(
			wgsl,
			plan.format,
			plan.format === 'js' ? plan.exportType : undefined,
		);

	try {
		let preprocessed = '';
		let output = '';

		if (plan.mode === 'preprocess') {
			const entryKey = Array.isArray(plan.entry) ? plan.entry[0] : plan.entry;
			const source = plan.fixtures[entryKey];
			if (source === undefined) {
				throw new Error(`Entry fixture not found: ${entryKey}`);
			}
			preprocessed = preprocessFn(source);
			output = wrapForPlan(preprocessed);
		} else if (plan.mode === 'link') {
			const linked = linkInMemory(plan.fixtures, plan.entry);
			preprocessed = preprocessFn(linked);
			output = wrapForPlan(preprocessed);
		} else {
			const linked = linkInMemory(plan.fixtures, plan.entry);
			preprocessed = preprocessFn(linked);
			const transformed = applyTransform(preprocessed, plan.transform);
			output = wrapForPlan(transformed);
		}

		let transformComparison: TransformSizeEntry[] | undefined;
		if (example.showTransformComparison === true) {
			const rawEntries: Array<{
				transform: ShowcaseTransform;
				label: string;
				bytes: number;
				preservesMainEntrypoint: boolean;
			}> = [];

			for (let i = 0; i < TRANSFORM_COMPARISON_SPECS.length; i += 1) {
				const spec = TRANSFORM_COMPARISON_SPECS[i];
				const candidateWgsl = applyTransform(preprocessed, spec.transform);
				const candidateOutput = wrapForPlan(candidateWgsl);
				rawEntries.push({
					transform: spec.transform,
					label: spec.label,
					bytes: utf8ByteLength(candidateOutput),
					preservesMainEntrypoint: MAIN_ENTRYPOINT_PATTERN.test(candidateWgsl),
				});
			}

			const baselineBytes = rawEntries[0] ? rawEntries[0].bytes : 0;
			transformComparison = [];
			for (let i = 0; i < rawEntries.length; i += 1) {
				const entry = rawEntries[i];
				const deltaBytes = entry.bytes - baselineBytes;
				const deltaPercent =
					baselineBytes > 0
						? Math.round(((entry.bytes - baselineBytes) / baselineBytes) * 1000) /
							10
						: 0;
				transformComparison.push({
					transform: entry.transform,
					label: entry.label,
					bytes: entry.bytes,
					deltaBytes,
					deltaPercent,
					preservesMainEntrypoint: entry.preservesMainEntrypoint,
				});
			}
		}

		const wallTimeMs = Math.max(0, now() - started);

		return {
			plan,
			ok: true,
			output,
			outputLanguage: plan.format,
			pipelineLabel,
			metrics: {
				wallTimeMs,
				inputBytes,
				outputBytes: utf8ByteLength(output),
				lineCount: countLines(output),
			},
			...(transformComparison ? { transformComparison } : {}),
		};
	} catch (err: unknown) {
		const wallTimeMs = Math.max(0, now() - started);
		return {
			plan,
			ok: false,
			output: '',
			outputLanguage: plan.format,
			pipelineLabel,
			diagnostic: toShowcaseDiagnostic(err),
			metrics: {
				wallTimeMs,
				inputBytes,
				outputBytes: 0,
				lineCount: 0,
			},
		};
	}
}

function safeDecodeURIComponent(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

function isUnsafeRouteKey(normalizedKey: string): boolean {
	return (
		normalizedKey.startsWith('/') ||
		normalizedKey.indexOf('..') !== -1 ||
		normalizedKey.indexOf('/') !== -1
	);
}

/**
 * Resolve a URL hash fragment (`#<key>`) against the showcase registry.
 */
export function resolveShowcaseRoute(
	rawHash: string,
	registry: ShowcaseRegistry,
): ShowcaseRouteResult {
	const cleaned = rawHash.trim().replace(/^#/, '').trim();
	if (cleaned === '' || cleaned === 'main-content') {
		if (registry.examples.length > 0) {
			return { kind: 'example', example: registry.examples[0] };
		}
		return { kind: 'unknown', rawKey: '' };
	}

	const decoded = safeDecodeURIComponent(cleaned);
	const normalizedRaw = cleaned.replace(/\\/g, '/');
	const normalizedDecoded = decoded.replace(/\\/g, '/');

	if (isUnsafeRouteKey(normalizedRaw) || isUnsafeRouteKey(normalizedDecoded)) {
		return { kind: 'unknown', rawKey: cleaned };
	}

	for (let i = 0; i < registry.examples.length; i += 1) {
		const example = registry.examples[i];
		if (example.key === decoded) {
			return { kind: 'example', example };
		}
	}

	const lowerDecoded = decoded.toLowerCase();
	for (let i = 0; i < registry.examples.length; i += 1) {
		const example = registry.examples[i];
		if (example.key.toLowerCase() === lowerDecoded) {
			return { kind: 'example', example };
		}
	}

	return { kind: 'unknown', rawKey: cleaned };
}

/**
 * Render categorized sidebar navigation HTML with relative `#<key>` links.
 */
export function renderShowcaseSidebar(
	registry: ShowcaseRegistry,
	activeKey?: string,
): string {
	const groups: string[] = [];

	for (let i = 0; i < registry.categories.length; i += 1) {
		const category = registry.categories[i];
		const items: string[] = [];

		for (let j = 0; j < category.examples.length; j += 1) {
			const example = category.examples[j];
			const isActive = activeKey !== undefined && example.key === activeKey;
			const className = isActive
				? 'showcase-sidebar-link is-active'
				: 'showcase-sidebar-link';
			const ariaCurrent = isActive ? ' aria-current="page"' : '';
			items.push(
				`<li><a class="${className}" href="#${escapeHtml(example.key)}"${ariaCurrent}>${escapeHtml(example.name)}</a></li>`,
			);
		}

		groups.push(
			[
				'<div class="showcase-sidebar-group">',
				`<h2 class="showcase-sidebar-heading">${escapeHtml(category.title)}</h2>`,
				`<ul class="showcase-sidebar-list">${items.join('')}</ul>`,
				'</div>',
			].join(''),
		);
	}

	return groups.join('');
}

function formatStringLiteral(value: string): string {
	return JSON.stringify(value);
}

function formatEntryInput(entry: string | readonly string[]): string {
	if (Array.isArray(entry)) {
		const items: string[] = [];
		for (let i = 0; i < entry.length; i += 1) {
			items.push(formatStringLiteral(entry[i]));
		}
		return `[${items.join(', ')}]`;
	}
	return formatStringLiteral(entry as string);
}

/**
 * Generate a copyable Node.js TypeScript snippet using real `wgsl-plus` APIs
 * followed by commented virtual fixture sections reflecting active controls.
 */
export function buildShowCodeSnippet(
	example: ShowcaseExample,
	plan: ShowcaseResolvedPlan,
): string {
	const lines: string[] = [`// Example: ${example.name} (${example.key})`, ''];

	if (plan.mode === 'preprocess') {
		const entryKey = Array.isArray(plan.entry) ? plan.entry[0] : plan.entry;
		lines.push("import * as fs from 'node:fs';");
		lines.push("import { advanced } from 'wgsl-plus';");
		lines.push('');
		lines.push(
			`const source = fs.readFileSync(${formatStringLiteral(entryKey)}, 'utf8');`,
		);
		lines.push('const wgsl = advanced.preprocess(source);');
		lines.push('console.log(wgsl);');
	} else if (plan.mode === 'link') {
		const entries = Array.isArray(plan.entry) ? plan.entry : [plan.entry];
		lines.push("import { advanced } from 'wgsl-plus';");
		lines.push('');
		lines.push(`const linked = advanced.link(${formatEntryInput(entries)});`);
		lines.push('const wgsl = advanced.preprocess(linked);');
		lines.push('console.log(wgsl);');
	} else {
		lines.push("import { compile } from 'wgsl-plus';");
		lines.push('');
		lines.push('const { code } = compile({');
		lines.push(`\tinput: ${formatEntryInput(plan.entry)},`);
		lines.push(`\tformat: ${formatStringLiteral(plan.format)},`);
		if (plan.format === 'js' && plan.exportType !== undefined) {
			lines.push(`\texportType: ${formatStringLiteral(plan.exportType)},`);
		}
		if (plan.transform === 'minify') {
			lines.push('\tminify: true,');
		} else if (plan.transform === 'prettify') {
			lines.push('\tprettify: true,');
		} else if (plan.transform === 'obfuscate') {
			lines.push('\tobfuscate: true,');
		}
		lines.push('});');
		lines.push('console.log(code);');
	}

	const fixtureKeys = Object.keys(plan.fixtures);
	for (let i = 0; i < fixtureKeys.length; i += 1) {
		const filePath = fixtureKeys[i];
		const fixtureLines = splitLines(plan.fixtures[filePath]);
		lines.push('');
		lines.push(`// --- ${filePath} ---`);
		for (let j = 0; j < fixtureLines.length; j += 1) {
			const fixtureLine = fixtureLines[j];
			lines.push(fixtureLine.length > 0 ? `// ${fixtureLine}` : '//');
		}
	}

	return lines.join('\n');
}
