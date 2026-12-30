import type {
	ShowcaseCategory,
	ShowcaseControlValues,
	ShowcaseExample,
	ShowcaseResolvedPlan,
} from '../types';
import { pickFixtures } from './fixture-helpers';

export function createDiagnosticsCategory(
	fixturesByPath: Readonly<Record<string, string>>,
): ShowcaseCategory {
	const missingIncludeExample: ShowcaseExample = {
		key: 'missing-include',
		category: 'diagnostics',
		name: 'Missing include',
		description:
			'When an `#include` target cannot be resolved, the linker throws a `WgslPlusError` pinpointing the including file (`main.wgsl`) and exact 1-based line number (`2`). See [Error & Line Mapping](documentation.html#error-line-mapping) and [Include Linker & Include-Once Guards](documentation.html#include-linker).',
		fixtures: pickFixtures(fixturesByPath, 'missing-include', ['main.wgsl']),
		entry: 'main.wgsl',
		mode: 'link',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		expectError: true,
	};

	const circularIncludeExample: ShowcaseExample = {
		key: 'circular-include',
		category: 'diagnostics',
		name: 'Circular include',
		description:
			'Active-stack cycle detection catches mutual `#include` cycles (`a.wgsl -> b.wgsl -> a.wgsl`) with the offending file and line (`b.wgsl:3`) without rejecting non-cyclic diamond include-once graphs. See [Error & Line Mapping](documentation.html#error-line-mapping) and [Include Linker & Include-Once Guards](documentation.html#include-linker).',
		fixtures: pickFixtures(fixturesByPath, 'circular-include', [
			'a.wgsl',
			'b.wgsl',
		]),
		entry: 'a.wgsl',
		mode: 'link',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		expectError: true,
	};

	const malformedIfExample: ShowcaseExample = {
		key: 'malformed-if',
		category: 'diagnostics',
		name: 'Malformed #if',
		description:
			'Strict `#if` expression validation rejects empty conditions, unbalanced parentheses, and C-disallowed string literals with a structured `WgslPlusError` instead of silently evaluating them as false or truthy. See [Error & Line Mapping](documentation.html#error-line-mapping) and [Preprocessor Directives](documentation.html#preprocessor-directives).',
		fixtures: pickFixtures(fixturesByPath, 'malformed-if', [
			'empty.wgsl',
			'unbalanced.wgsl',
			'string-literal.wgsl',
		]),
		entry: 'empty.wgsl',
		mode: 'preprocess',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		expectError: true,
		controls: [
			{
				type: 'select',
				id: 'case',
				label: 'Failure case',
				options: [
					{ value: 'empty', label: 'Empty #if condition' },
					{ value: 'unbalanced', label: 'Unbalanced parentheses' },
					{ value: 'string-literal', label: 'String literal in #if' },
				],
				defaultValue: 'empty',
				description:
					'Selects a malformed #if expression to inspect the exact preprocessor diagnostic.',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			let entry = 'empty.wgsl';
			if (values.case === 'unbalanced') {
				entry = 'unbalanced.wgsl';
			} else if (values.case === 'string-literal') {
				entry = 'string-literal.wgsl';
			}

			return {
				fixtures: {
					[entry]: baseFixtures[entry],
				},
				entry,
				mode: 'preprocess',
				format: 'wgsl',
				transform: 'none',
			};
		},
	};

	const unexpectedIncludeExample: ShowcaseExample = {
		key: 'unexpected-include-after-link',
		category: 'diagnostics',
		name: 'Unexpected #include after link',
		description:
			'Any leftover `#include` directive reaching the preprocessor fails loudly instead of leaking into WGSL—whether a malformed `#include` without quotes slipped past the linker or an unlinked file was passed directly to `advanced.preprocess`. See [Error & Line Mapping](documentation.html#error-line-mapping) and [Include Linker & Include-Once Guards](documentation.html#include-linker).',
		fixtures: pickFixtures(fixturesByPath, 'unexpected-include-after-link', [
			'malformed.wgsl',
			'unlinked.wgsl',
		]),
		entry: 'malformed.wgsl',
		mode: 'link',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		expectError: true,
		controls: [
			{
				type: 'select',
				id: 'scenario',
				label: 'Scenario',
				options: [
					{
						value: 'malformed-after-link',
						label: 'Malformed #include after link',
					},
					{
						value: 'unlinked-preprocess',
						label: 'Unlinked #include in preprocess',
					},
				],
				defaultValue: 'malformed-after-link',
				description:
					'Switches between a malformed #include after linking and an unlinked #include passed directly to preprocess.',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			if (values.scenario === 'unlinked-preprocess') {
				return {
					fixtures: {
						'unlinked.wgsl': baseFixtures['unlinked.wgsl'],
					},
					entry: 'unlinked.wgsl',
					mode: 'preprocess',
					format: 'wgsl',
					transform: 'none',
				};
			}

			return {
				fixtures: {
					'malformed.wgsl': baseFixtures['malformed.wgsl'],
				},
				entry: 'malformed.wgsl',
				mode: 'link',
				format: 'wgsl',
				transform: 'none',
			};
		},
	};

	return {
		id: 'diagnostics',
		title: 'Diagnostics',
		examples: [
			missingIncludeExample,
			circularIncludeExample,
			malformedIfExample,
			unexpectedIncludeExample,
		],
	};
}
