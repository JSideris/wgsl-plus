import { linkInMemory } from './utils/browser-link';
import { wrapOutput, type BrowserOutputFormat } from './utils/wrap-output';

export type HomeDemoFile =
	| 'main.wgsl'
	| 'common/lighting.wgsl'
	| 'common/shadows.wgsl';

export interface HomeDemoState {
	enableShadows: boolean;
	activeFile: HomeDemoFile;
	outputFormat: BrowserOutputFormat;
}

export interface HomeDemoOutput {
	fixtures: Record<HomeDemoFile, string>;
	linked: string;
	preprocessed: string;
	wrapped: string;
	activeFileSource: string;
	includedCount: number;
}

export const HOME_DEMO_FILES: readonly HomeDemoFile[] = [
	'main.wgsl',
	'common/lighting.wgsl',
	'common/shadows.wgsl',
];

export const DEFAULT_HOME_DEMO_STATE: HomeDemoState = {
	enableShadows: true,
	activeFile: 'main.wgsl',
	outputFormat: 'wgsl',
};

const LIGHTING_WGSL = [
	'#define MAX_CASCADES 4u',
	'',
	'struct Light {',
	'\tdirection: vec3<f32>,',
	'\tcolor: vec3<f32>,',
	'}',
	'',
	'fn lambert(n: vec3<f32>, l: vec3<f32>) -> f32 {',
	'\treturn max(dot(normalize(n), normalize(l)), 0.0);',
	'}',
].join('\n');

const SHADOWS_WGSL = [
	'#include "lighting.wgsl"',
	'',
	'fn sample_shadow(pos: vec3<f32>, cascades: u32) -> f32 {',
	'\tlet count = min(cascades, MAX_CASCADES);',
	'\tlet depth = clamp(length(pos) / f32(count), 0.0, 1.0);',
	'\treturn 1.0 - depth * 0.45;',
	'}',
].join('\n');

function buildMainWgsl(enableShadows: boolean): string {
	const flagLine = enableShadows
		? '#define ENABLE_SHADOWS'
		: '// ENABLE_SHADOWS disabled';

	return [
		flagLine,
		'#include "common/lighting.wgsl"',
		'#ifdef ENABLE_SHADOWS',
		'#include "common/shadows.wgsl"',
		'#endif',
		'',
		'@fragment',
		'fn fs_main(',
		'\t@location(0) world_pos: vec3<f32>,',
		'\t@location(1) normal: vec3<f32>,',
		') -> @location(0) vec4<f32> {',
		'\tlet sun = Light(vec3<f32>(0.4, 0.8, 0.3), vec3<f32>(1.0, 0.96, 0.9));',
		'\tlet diffuse = lambert(normal, sun.direction);',
		'#ifdef ENABLE_SHADOWS',
		'\tlet shadow = sample_shadow(world_pos, MAX_CASCADES);',
		'#else',
		'\tlet shadow = 1.0;',
		'#endif',
		'\treturn vec4<f32>(sun.color * diffuse * shadow, 1.0);',
		'}',
	].join('\n');
}

/**
 * Builds a fresh 3-file virtual WGSL+ fixture graph for the homepage demo.
 */
export function createHomeDemoFixtures(
	enableShadows: boolean,
): Record<HomeDemoFile, string> {
	return {
		'main.wgsl': buildMainWgsl(enableShadows),
		'common/lighting.wgsl': LIGHTING_WGSL,
		'common/shadows.wgsl': SHADOWS_WGSL,
	};
}

/**
 * Runs the homepage demo pipeline in strict order:
 * `linkInMemory` -> `preprocessFn` -> `wrapOutput`.
 */
export function runHomeDemo(
	state: Pick<HomeDemoState, 'enableShadows' | 'outputFormat'> & {
		activeFile?: HomeDemoFile;
	},
	preprocessFn: (code: string) => string,
): HomeDemoOutput {
	const fixtures = createHomeDemoFixtures(state.enableShadows);
	const linked = linkInMemory(fixtures, 'main.wgsl');
	const preprocessed = preprocessFn(linked);
	const wrapped = wrapOutput(
		preprocessed,
		state.outputFormat,
		state.outputFormat === 'js' ? 'esm' : undefined,
	);
	const activeFile: HomeDemoFile = state.activeFile ?? 'main.wgsl';
	const activeFileSource = fixtures[activeFile];
	const includedCount = state.enableShadows ? 3 : 2;

	return {
		fixtures,
		linked,
		preprocessed,
		wrapped,
		activeFileSource,
		includedCount,
	};
}
