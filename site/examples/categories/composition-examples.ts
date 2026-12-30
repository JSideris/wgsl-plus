import type {
	ShowcaseCategory,
	ShowcaseControlValues,
	ShowcaseExample,
	ShowcaseResolvedPlan,
} from '../types';
import { cloneFixtures, pickFixtures } from './fixture-helpers';

export function createCompositionCategory(
	fixturesByPath: Readonly<Record<string, string>>,
): ShowcaseCategory {
	const diamondExample: ShowcaseExample = {
		key: 'diamond-include-once',
		category: 'composition',
		name: 'Diamond include-once',
		description:
			'Both `a.wgsl` and `b.wgsl` include `common.wgsl`, yet WGSL+ automatically deduplicates active includes without requiring `#pragma once`, emitting `common → a → b → main` in first-seen order. Toggle the inactive `#if 0` guard to confirm skipped branches do not suppress a later active include. See [Include Linker & Include-Once Guards](documentation.html#include-linker).',
		fixtures: pickFixtures(fixturesByPath, 'diamond-include-once', [
			'main.wgsl',
			'a.wgsl',
			'b.wgsl',
			'common.wgsl',
		]),
		entry: 'main.wgsl',
		mode: 'link',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		controls: [
			{
				type: 'toggle',
				id: 'inactiveFirst',
				label: 'Prepend inactive #if 0 #include "common.wgsl"',
				defaultValue: false,
				description:
					'Inactive conditional branches skip #include directives without marking common.wgsl as already included.',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			const fixtures = cloneFixtures(baseFixtures);
			if (values.inactiveFirst === true) {
				fixtures['main.wgsl'] =
					`#if 0\n#include "common.wgsl"\n#endif\n${fixtures['main.wgsl']}`;
			}
			return {
				fixtures,
				entry: 'main.wgsl',
				mode: 'link',
				format: 'wgsl',
				transform: 'none',
			};
		},
	};

	const nestedExample: ShowcaseExample = {
		key: 'nested-includes',
		category: 'composition',
		name: 'Nested includes',
		description:
			'Resolves nested directory-relative `#include` chains (`root.wgsl` → `sub/mid.wgsl` → `shared/leaf.wgsl`), including indented `#include` directives and parent directory traversal (`../`), then expands macros like `LEAF_BIAS` during preprocessing. See [Include Linker & Include-Once Guards](documentation.html#include-linker) and [Preprocessor Directives](documentation.html#preprocessor-directives).',
		fixtures: pickFixtures(fixturesByPath, 'nested-includes', [
			'root.wgsl',
			'sub/mid.wgsl',
			'shared/leaf.wgsl',
		]),
		entry: 'root.wgsl',
		mode: 'link',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
	};

	const multiEntryExample: ShowcaseExample = {
		key: 'multi-entry-link',
		category: 'composition',
		name: 'Multi-entry link',
		description:
			"Passing multiple entry files (`compile({ input: ['vertex.wgsl', 'fragment.wgsl'] })` or `advanced.link(['vertex.wgsl', 'fragment.wgsl'])`) concatenates entries in exact argument order while sharing a single include-once table so `shared.wgsl` (`struct FrameData`) is emitted once. See [Include Linker & Include-Once Guards](documentation.html#include-linker) and [CLI & Programmatic API Reference](documentation.html#cli-and-api).",
		fixtures: pickFixtures(fixturesByPath, 'multi-entry-link', [
			'vertex.wgsl',
			'fragment.wgsl',
			'shared.wgsl',
		]),
		entry: ['vertex.wgsl', 'fragment.wgsl'],
		mode: 'link',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		controls: [
			{
				type: 'select',
				id: 'entryOrder',
				label: 'Entry order',
				options: [
					{ value: 'vertex-first', label: 'vertex.wgsl, fragment.wgsl' },
					{ value: 'fragment-first', label: 'fragment.wgsl, vertex.wgsl' },
				],
				defaultValue: 'vertex-first',
				description:
					'Entries are linked in argument order while sharing one include-once deduplication table.',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			const fixtures = cloneFixtures(baseFixtures);
			const entry =
				values.entryOrder === 'fragment-first'
					? ['fragment.wgsl', 'vertex.wgsl']
					: ['vertex.wgsl', 'fragment.wgsl'];
			return {
				fixtures,
				entry,
				mode: 'link',
				format: 'wgsl',
				transform: 'none',
			};
		},
	};

	return {
		id: 'composition',
		title: 'Modular Composition',
		examples: [diamondExample, nestedExample, multiEntryExample],
	};
}
