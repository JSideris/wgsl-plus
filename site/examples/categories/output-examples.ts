import type {
	BrowserExportType,
	BrowserOutputFormat,
} from '../../utils/wrap-output';
import type {
	ShowcaseCategory,
	ShowcaseControlValues,
	ShowcaseExample,
	ShowcaseResolvedPlan,
	ShowcaseTransform,
} from '../types';
import { cloneFixtures, pickFixtures } from './fixture-helpers';

export function createOutputCategory(
	fixturesByPath: Readonly<Record<string, string>>,
): ShowcaseCategory {
	const multiFormatExample: ShowcaseExample = {
		key: 'multi-format-output',
		category: 'output',
		name: 'Emit WGSL / JS ESM / JS CJS / TS',
		description:
			'Wraps linked and preprocessed WGSL into raw `.wgsl`, JavaScript ESM (`export default`), JavaScript CommonJS (`module.exports =`), or TypeScript (`export default`) template literals while escaping `\\`, `` ` ``, and `${` in exact `generateOutput` order. See [Multi-Format Output](documentation.html#multi-format-output) and [CLI & Programmatic API Reference](documentation.html#cli-and-api).',
		fixtures: pickFixtures(fixturesByPath, 'multi-format-output', [
			'main.wgsl',
			'palette.wgsl',
		]),
		entry: 'main.wgsl',
		mode: 'compile-memory',
		defaultFormat: 'js',
		defaultExportType: 'esm',
		defaultTransform: 'none',
		controls: [
			{
				type: 'select',
				id: 'target',
				label: 'Output format',
				options: [
					{ value: 'wgsl', label: 'WGSL (.wgsl)' },
					{ value: 'js-esm', label: 'JavaScript ESM (.js)' },
					{ value: 'js-cjs', label: 'JavaScript CommonJS (.js)' },
					{ value: 'ts', label: 'TypeScript (.ts)' },
				],
				defaultValue: 'js-esm',
				description:
					'Selects raw WGSL or a JavaScript/TypeScript module wrapper with template-literal escaping.',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			const fixtures = cloneFixtures(baseFixtures);
			const target = values.target;

			let format: BrowserOutputFormat = 'js';
			let exportType: BrowserExportType | undefined = 'esm';

			if (target === 'wgsl') {
				format = 'wgsl';
				exportType = undefined;
			} else if (target === 'js-cjs') {
				format = 'js';
				exportType = 'commonjs';
			} else if (target === 'ts') {
				format = 'ts';
				exportType = undefined;
			}

			return {
				fixtures,
				entry: 'main.wgsl',
				mode: 'compile-memory',
				format,
				...(exportType !== undefined ? { exportType } : {}),
				transform: 'none',
			};
		},
	};

	const transformsExample: ShowcaseExample = {
		key: 'transforms',
		category: 'output',
		name: 'Minify vs prettify vs obfuscate',
		description:
			'Compares mutually exclusive output transforms (`minify`, `prettify`, `obfuscate`) against the preprocessed baseline. Non-obfuscated modes strip `#binding` and `#entrypoint` configuration directives, whereas `obfuscate` emits a `//#!binding` mapping header, renames structs and helpers, and preserves `.rgb`/`.a` vector swizzles and the `main` entry point. See [Minify, Prettify & Obfuscate](documentation.html#transforms) and [Notes & Limitations](documentation.html#limitations).',
		fixtures: pickFixtures(fixturesByPath, 'transforms', ['main.wgsl']),
		entry: 'main.wgsl',
		mode: 'compile-memory',
		defaultFormat: 'wgsl',
		defaultTransform: 'minify',
		showTransformComparison: true,
		controls: [
			{
				type: 'select',
				id: 'transform',
				label: 'Transform (mutually exclusive)',
				options: [
					{ value: 'none', label: 'None (preprocessed)' },
					{ value: 'minify', label: 'Minify (-m)' },
					{ value: 'prettify', label: 'Prettify (-p)' },
					{ value: 'obfuscate', label: 'Obfuscate (-b)' },
				],
				defaultValue: 'minify',
				description:
					'Applies at most one browser-safe transform after linking and preprocessing.',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			const fixtures = cloneFixtures(baseFixtures);
			const rawTransform = values.transform;
			const transform: ShowcaseTransform =
				rawTransform === 'none' ||
				rawTransform === 'minify' ||
				rawTransform === 'prettify' ||
				rawTransform === 'obfuscate'
					? rawTransform
					: 'minify';

			return {
				fixtures,
				entry: 'main.wgsl',
				mode: 'compile-memory',
				format: 'wgsl',
				transform,
			};
		},
	};

	return {
		id: 'output',
		title: 'Multi-Target Bundling',
		examples: [multiFormatExample, transformsExample],
	};
}
