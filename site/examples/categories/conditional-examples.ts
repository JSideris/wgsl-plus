import type {
	ShowcaseCategory,
	ShowcaseControlValues,
	ShowcaseExample,
	ShowcaseResolvedPlan,
} from '../types';
import { cloneFixtures, pickFixtures } from './fixture-helpers';

export function createConditionalCategory(
	fixturesByPath: Readonly<Record<string, string>>,
): ShowcaseCategory {
	const shadowQualityExample: ShowcaseExample = {
		key: 'shadow-quality',
		category: 'conditional',
		name: 'Shadow quality struct',
		description:
			'Uses nested numeric `#if` comparisons (`SHADOW_QUALITY > 0` and `SHADOW_QUALITY > 1`) from the repository README to emit only the `struct LightingConfig` fields needed for off, low, or high shadow presets. See [Preprocessor Directives](documentation.html#preprocessor-directives).',
		fixtures: pickFixtures(fixturesByPath, 'shadow-quality', ['main.wgsl']),
		entry: 'main.wgsl',
		mode: 'preprocess',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		controls: [
			{
				type: 'select',
				id: 'shadowQuality',
				label: 'SHADOW_QUALITY',
				options: [
					{ value: '0', label: '0 (Off)' },
					{ value: '1', label: '1 (Low)' },
					{ value: '2', label: '2 (High)' },
				],
				defaultValue: '2',
				description:
					'Controls nested #if SHADOW_QUALITY > 0 and #if SHADOW_QUALITY > 1 branches.',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			const fixtures = cloneFixtures(baseFixtures);
			const rawQuality = values.shadowQuality;
			const quality =
				rawQuality === '0' || rawQuality === '1' || rawQuality === '2'
					? rawQuality
					: '2';
			fixtures['main.wgsl'] = fixtures['main.wgsl'].replace(
				/^#define\s+SHADOW_QUALITY\s+\d+/m,
				`#define SHADOW_QUALITY ${quality}`,
			);
			return {
				fixtures,
				entry: 'main.wgsl',
				mode: 'preprocess',
				format: 'wgsl',
				transform: 'none',
			};
		},
	};

	const platformExample: ShowcaseExample = {
		key: 'platform-mobile-desktop',
		category: 'conditional',
		name: 'Platform mobile / desktop',
		description:
			'Switches `MAX_LIGHTS` (`4` vs `16`) and `WORKGROUP_SIZE` (`64` vs `128`) with `#ifdef MOBILE` / `#else` so the same compute shader specializes for mobile or desktop WebGPU hardware. See [Preprocessor Directives](documentation.html#preprocessor-directives).',
		fixtures: pickFixtures(fixturesByPath, 'platform-mobile-desktop', [
			'main.wgsl',
		]),
		entry: 'main.wgsl',
		mode: 'preprocess',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		controls: [
			{
				type: 'toggle',
				id: 'mobile',
				label: '#define MOBILE',
				defaultValue: false,
				description:
					'Defines MOBILE to switch MAX_LIGHTS (16 → 4) and WORKGROUP_SIZE (128 → 64).',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			const fixtures = cloneFixtures(baseFixtures);
			const isMobile = values.mobile === true;
			const prefix = isMobile
				? '#define MOBILE\n'
				: '// Desktop target (MOBILE undefined)\n';
			fixtures['main.wgsl'] = `${prefix}${fixtures['main.wgsl']}`;
			return {
				fixtures,
				entry: 'main.wgsl',
				mode: 'preprocess',
				format: 'wgsl',
				transform: 'none',
			};
		},
	};

	const shaderVariantsExample: ShowcaseExample = {
		key: 'shader-variants',
		category: 'conditional',
		name: 'Shader variants',
		description:
			'Combines independent `#ifdef` feature flags (`VARIANT_NORMAL_MAPPING` and `VARIANT_SKINNING`) to emit exact `@location(...)` vertex attribute layouts alongside `#entrypoint "vs_main"`. See [Preprocessor Directives](documentation.html#preprocessor-directives) and [Minify, Prettify & Obfuscate](documentation.html#transforms).',
		fixtures: pickFixtures(fixturesByPath, 'shader-variants', ['main.wgsl']),
		entry: 'main.wgsl',
		mode: 'preprocess',
		defaultFormat: 'wgsl',
		defaultTransform: 'none',
		controls: [
			{
				type: 'toggle',
				id: 'normalMapping',
				label: '#define VARIANT_NORMAL_MAPPING',
				defaultValue: true,
				description:
					'Emits @location(2) tangent and @location(3) texcoord when enabled, or @location(2) texcoord when disabled.',
			},
			{
				type: 'toggle',
				id: 'skinning',
				label: '#define VARIANT_SKINNING',
				defaultValue: true,
				description:
					'Emits @location(4) joints and @location(5) weights for GPU skinning.',
			},
		],
		resolvePlan(
			baseFixtures: Readonly<Record<string, string>>,
			values: Readonly<ShowcaseControlValues>,
		): ShowcaseResolvedPlan {
			const fixtures = cloneFixtures(baseFixtures);
			const normalMapping = values.normalMapping !== false;
			const skinning = values.skinning !== false;

			if (!normalMapping) {
				fixtures['main.wgsl'] = fixtures['main.wgsl'].replace(
					/^#define\s+VARIANT_NORMAL_MAPPING\b.*$/m,
					'// VARIANT_NORMAL_MAPPING disabled',
				);
			}
			if (!skinning) {
				fixtures['main.wgsl'] = fixtures['main.wgsl'].replace(
					/^#define\s+VARIANT_SKINNING\b.*$/m,
					'// VARIANT_SKINNING disabled',
				);
			}

			return {
				fixtures,
				entry: 'main.wgsl',
				mode: 'preprocess',
				format: 'wgsl',
				transform: 'none',
			};
		},
	};

	return {
		id: 'conditional',
		title: 'Conditional Feature Flags',
		examples: [shadowQualityExample, platformExample, shaderVariantsExample],
	};
}
