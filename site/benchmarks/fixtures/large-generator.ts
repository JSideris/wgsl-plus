export const DEFAULT_LARGE_SEED = 0x5747534c;
export const DEFAULT_LARGE_FILE_COUNT = 64;

export const DEFAULT_LARGE_PREAMBLE = [
	'// Shared base WGSL+ preamble for the deterministic large benchmark graph',
	'#define BASE_SCALE 0.125',
	'#define CLAMP01(x) clamp((x), 0.0, 1.0)',
	'#define MIX_WEIGHT(a, b, t) ((a) * (1.0 - (t)) + (b) * (t))',
	'#define SHADER_TIER 2',
	'',
	'struct LargeUniforms {',
	'\ttime: f32,',
	'\tgain: f32,',
	'\tbias: f32,',
	'\tgamma: f32,',
	'\taccent: vec3<f32>,',
	'\tpad0: f32,',
	'};',
	'',
	'fn base_bias(v: f32) -> f32 {',
	'\treturn CLAMP01(v * BASE_SCALE + 0.0625);',
	'}',
	'',
].join('\n');

export interface LargeGraphOptions {
	seed?: number;
	fileCount?: number;
	preamble?: string;
}

export interface LargeFixtureGraph {
	files: Record<string, string>;
	entry: string;
	seed: number;
	fileCount: number;
}

function createMulberry32(initialSeed: number): () => number {
	let state = initialSeed >>> 0;
	return (): number => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function pad2(index: number): string {
	return index < 10 ? '0' + String(index) : String(index);
}

function pickDistinctIndices(
	nextRandom: () => number,
	poolSize: number,
	desiredCount: number,
): number[] {
	const count = Math.min(poolSize, desiredCount);
	const picked: number[] = [];
	const used: Record<number, boolean> = {};

	let attempts = 0;
	while (picked.length < count && attempts < poolSize * 8 + 16) {
		const candidate = Math.floor(nextRandom() * poolSize);
		if (!used[candidate]) {
			used[candidate] = true;
			picked.push(candidate);
		}
		attempts++;
	}

	for (let idx = 0; picked.length < count && idx < poolSize; idx++) {
		if (!used[idx]) {
			used[idx] = true;
			picked.push(idx);
		}
	}

	picked.sort((a, b) => a - b);
	return picked;
}

function formatFloat(value: number): string {
	return value.toFixed(4);
}

/**
 * Generates a deterministic, strictly acyclic multi-file WGSL+ benchmark graph
 * with diamond includes, nested conditionals, and macro-heavy headers.
 */
export function generateLargeFixtureGraph(
	options?: LargeGraphOptions,
): LargeFixtureGraph {
	const seed =
		options && typeof options.seed === 'number' && isFinite(options.seed)
			? options.seed >>> 0
			: DEFAULT_LARGE_SEED;

	const fileCount =
		options &&
		options.fileCount !== undefined &&
		typeof options.fileCount === 'number' &&
		isFinite(options.fileCount)
			? Math.max(10, Math.floor(options.fileCount))
			: DEFAULT_LARGE_FILE_COUNT;

	const preamble =
		options && typeof options.preamble === 'string'
			? options.preamble
			: DEFAULT_LARGE_PREAMBLE;

	const nextRandom = createMulberry32(seed);

	const headerCount = Math.min(8, Math.max(2, fileCount - 4));
	const remaining = fileCount - 2 - headerCount;
	const moduleCount = Math.max(
		1,
		Math.min(remaining - 1, Math.ceil((remaining * 28) / 54)),
	);
	const stageCount = remaining - moduleCount;

	const files: Record<string, string> = {};
	files['base/preamble.wgsl'] = preamble;

	// 1. Macro-heavy headers
	for (let h = 0; h < headerCount; h++) {
		const id = pad2(h);
		const gain = formatFloat(0.45 + nextRandom() * 0.5);
		const bias = formatFloat(0.02 + nextRandom() * 0.14);
		const tierFactor = formatFloat(1.05 + nextRandom() * 0.35);
		const lines = [
			`// Generated header ${id}`,
			'#include "../base/preamble.wgsl"',
			`#define HDR_${id}_GAIN ${gain}`,
			`#define HDR_${id}_BIAS ${bias}`,
			`#define HDR_${id}_BLEND(a, b) MIX_WEIGHT((a), (b), HDR_${id}_BIAS)`,
			'#if SHADER_TIER >= 2',
			`#define HDR_${id}_WEIGHT (${gain} * ${tierFactor})`,
			'#elif SHADER_TIER == 1',
			`#define HDR_${id}_WEIGHT ${gain}`,
			'#else',
			`#define HDR_${id}_WEIGHT BASE_SCALE`,
			'#endif',
			'',
		];
		files[`headers/header_${id}.wgsl`] = lines.join('\n');
	}

	// 2. Modules (dense diamond includes on headers + strictly earlier modules)
	for (let m = 0; m < moduleCount; m++) {
		const id = pad2(m);
		const desiredHeaders = 2 + (nextRandom() < 0.5 ? 1 : 0);
		const headerIndices = pickDistinctIndices(
			nextRandom,
			headerCount,
			desiredHeaders,
		);
		const desiredPrevModules = m === 0 ? 0 : Math.min(m, 1 + (nextRandom() < 0.65 ? 1 : 0));
		const prevModuleIndices =
			desiredPrevModules > 0
				? pickDistinctIndices(nextRandom, m, desiredPrevModules)
				: [];

		const lines: string[] = [`// Generated module ${id}`];
		for (let i = 0; i < headerIndices.length; i++) {
			lines.push(`#include "../headers/header_${pad2(headerIndices[i])}.wgsl"`);
		}
		for (let i = 0; i < prevModuleIndices.length; i++) {
			lines.push(`#include "mod_${pad2(prevModuleIndices[i])}.wgsl"`);
		}

		const primaryHeader = pad2(headerIndices[0]);
		const secondaryHeader = pad2(headerIndices[headerIndices.length - 1]);
		const shift = formatFloat(0.05 + nextRandom() * 0.25);

		lines.push('');
		lines.push(`fn mod_${id}_eval(v: vec3<f32>, k: f32) -> vec3<f32> {`);
		lines.push(`\tlet gain = HDR_${primaryHeader}_WEIGHT * (0.5 + base_bias(k));`);
		lines.push(
			`\tvar acc = vec3<f32>(HDR_${primaryHeader}_BLEND(v.x, k), HDR_${secondaryHeader}_BLEND(v.y, k), v.z) * gain;`,
		);

		for (let i = 0; i < prevModuleIndices.length; i++) {
			const prevId = pad2(prevModuleIndices[i]);
			lines.push(`\tacc = acc + mod_${prevId}_eval(v, k + ${shift}) * 0.25;`);
		}

		lines.push('#ifdef ENABLE_DETAIL_PASS');
		lines.push('#if LARGE_GRAPH_TIER >= 2');
		lines.push(
			`\tacc = acc + vec3<f32>(HDR_${primaryHeader}_BIAS, HDR_${secondaryHeader}_BIAS, ${shift}) * HDR_${primaryHeader}_GAIN;`,
		);
		lines.push('#else');
		lines.push(`\tacc = acc * HDR_${primaryHeader}_GAIN;`);
		lines.push('#endif');
		lines.push('#endif');
		lines.push(
			'\treturn vec3<f32>(CLAMP01(acc.x), CLAMP01(acc.y), CLAMP01(acc.z));',
		);
		lines.push('}');
		lines.push('');

		files[`modules/mod_${id}.wgsl`] = lines.join('\n');
	}

	// 3. Stages (2–3 modules + 1 header, plus periodic inactive conditional include)
	for (let s = 0; s < stageCount; s++) {
		const id = pad2(s);
		const desiredModules = Math.min(
			moduleCount,
			2 + (nextRandom() < 0.5 ? 1 : 0),
		);
		const modIndices = pickDistinctIndices(
			nextRandom,
			moduleCount,
			desiredModules,
		);
		const headerIndex = Math.floor(nextRandom() * headerCount);
		const headerId = pad2(headerIndex);
		const mixFactor = formatFloat(0.15 + nextRandom() * 0.45);

		const lines: string[] = [
			`// Generated stage ${id}`,
			`#include "../headers/header_${headerId}.wgsl"`,
		];
		for (let i = 0; i < modIndices.length; i++) {
			lines.push(`#include "../modules/mod_${pad2(modIndices[i])}.wgsl"`);
		}
		if (s % 4 === 0) {
			lines.push('#if 0');
			lines.push('#include "../modules/mod_00.wgsl"');
			lines.push('#endif');
		}

		lines.push('');
		lines.push(`fn stage_${id}_eval(p: vec3<f32>, u: LargeUniforms) -> vec3<f32> {`);
		lines.push(`\tvar sum = p * HDR_${headerId}_GAIN + u.accent * ${mixFactor};`);
		for (let i = 0; i < modIndices.length; i++) {
			const modId = pad2(modIndices[i]);
			lines.push(`\tsum = sum + mod_${modId}_eval(p, u.time + ${formatFloat((i + 1) * 0.1)}) * 0.35;`);
		}
		lines.push(
			`\treturn vec3<f32>(CLAMP01(sum.x + u.bias), CLAMP01(sum.y + u.bias), CLAMP01(sum.z + u.bias));`,
		);
		lines.push('}');
		lines.push('');

		files[`stages/stage_${id}.wgsl`] = lines.join('\n');
	}

	// 4. Entrypoint main.wgsl
	const mainLines: string[] = [
		'// Deterministic large WGSL+ benchmark entrypoint',
		'#define LARGE_GRAPH_TIER 2',
		'#define ENABLE_DETAIL_PASS',
		'#define ENABLE_POST_CURVE',
		'',
		'#binding "large_uniforms"',
		'#entrypoint "main"',
		'',
		'#include "base/preamble.wgsl"',
	];
	for (let s = 0; s < stageCount; s++) {
		mainLines.push(`#include "stages/stage_${pad2(s)}.wgsl"`);
	}
	mainLines.push('');
	mainLines.push('@group(0) @binding(0) var<uniform> large_uniforms: LargeUniforms;');
	mainLines.push('');
	mainLines.push('@fragment');
	mainLines.push('fn main(@location(0) p: vec3<f32>) -> @location(0) vec4<f32> {');
	mainLines.push('\tvar total = vec3<f32>(0.0, 0.0, 0.0);');
	const invStageCount = formatFloat(1 / stageCount);
	for (let s = 0; s < stageCount; s++) {
		mainLines.push(
			`\ttotal = total + stage_${pad2(s)}_eval(p, large_uniforms) * ${invStageCount};`,
		);
	}
	mainLines.push('\tvar out_color = total * large_uniforms.gain;');
	mainLines.push('#ifdef ENABLE_POST_CURVE');
	mainLines.push('\tout_color = pow(max(out_color, vec3<f32>(0.0001)), vec3<f32>(large_uniforms.gamma));');
	mainLines.push('#endif');
	mainLines.push('\treturn vec4<f32>(out_color, 1.0);');
	mainLines.push('}');
	mainLines.push('');

	files['main.wgsl'] = mainLines.join('\n');

	return {
		files,
		entry: 'main.wgsl',
		seed,
		fileCount,
	};
}
