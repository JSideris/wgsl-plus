#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_LARGE_SEED = 0x5747534c;
export const DEFAULT_LARGE_FILE_COUNT = 64;

const DEFAULT_LARGE_PREAMBLE = [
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

const INCLUDE_DIRECTIVE_PATTERN = /^\s*#include\s+"[^"]+"/;

function createMulberry32(initialSeed) {
	let state = initialSeed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function pad2(index) {
	return index < 10 ? '0' + String(index) : String(index);
}

function pickDistinctIndices(nextRandom, poolSize, desiredCount) {
	const count = Math.min(poolSize, desiredCount);
	const picked = [];
	const used = {};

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

function formatFloat(value) {
	return value.toFixed(4);
}

/**
 * Deterministic large WGSL+ fixture graph generator mirroring
 * `site/benchmarks/fixtures/large-generator.ts` byte-for-byte.
 */
export function generateLargeGraphNode(options = {}) {
	const seed =
		options && typeof options.seed === 'number' && Number.isFinite(options.seed)
			? options.seed >>> 0
			: DEFAULT_LARGE_SEED;

	const fileCount =
		options &&
		options.fileCount !== undefined &&
		typeof options.fileCount === 'number' &&
		Number.isFinite(options.fileCount)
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

	const files = {};
	files['base/preamble.wgsl'] = preamble;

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

	for (let m = 0; m < moduleCount; m++) {
		const id = pad2(m);
		const desiredHeaders = 2 + (nextRandom() < 0.5 ? 1 : 0);
		const headerIndices = pickDistinctIndices(
			nextRandom,
			headerCount,
			desiredHeaders,
		);
		const desiredPrevModules =
			m === 0 ? 0 : Math.min(m, 1 + (nextRandom() < 0.65 ? 1 : 0));
		const prevModuleIndices =
			desiredPrevModules > 0
				? pickDistinctIndices(nextRandom, m, desiredPrevModules)
				: [];

		const lines = [`// Generated module ${id}`];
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

		const lines = [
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
			lines.push(
				`\tsum = sum + mod_${modId}_eval(p, u.time + ${formatFloat((i + 1) * 0.1)}) * 0.35;`,
			);
		}
		lines.push(
			`\treturn vec3<f32>(CLAMP01(sum.x + u.bias), CLAMP01(sum.y + u.bias), CLAMP01(sum.z + u.bias));`,
		);
		lines.push('}');
		lines.push('');

		files[`stages/stage_${id}.wgsl`] = lines.join('\n');
	}

	const mainLines = [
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
	mainLines.push(
		'\tout_color = pow(max(out_color, vec3<f32>(0.0001)), vec3<f32>(large_uniforms.gamma));',
	);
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

export function computeMedian(samples) {
	const n = samples.length;
	if (n === 0) {
		return 0;
	}
	const sorted = samples.slice().sort((a, b) => a - b);
	if (n % 2 === 1) {
		return sorted[(n - 1) / 2];
	}
	return (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

export function computePercentile(samples, percentile) {
	const n = samples.length;
	if (n === 0) {
		return 0;
	}
	const clampedPct = Math.min(100, Math.max(0, percentile));
	const sorted = samples.slice().sort((a, b) => a - b);
	const idx = Math.min(
		n - 1,
		Math.max(0, Math.ceil((clampedPct / 100) * n) - 1),
	);
	return sorted[idx];
}

function computeTimingStats(coldMs, warmSamplesMs) {
	const safeCold = coldMs > 0 ? coldMs : 0;
	const clamped = warmSamplesMs.map((v) => (v > 0 ? v : 0));
	let warmMinMs = 0;
	let warmMaxMs = 0;
	for (let i = 0; i < clamped.length; i++) {
		if (i === 0 || clamped[i] < warmMinMs) {
			warmMinMs = clamped[i];
		}
		if (i === 0 || clamped[i] > warmMaxMs) {
			warmMaxMs = clamped[i];
		}
	}
	return {
		coldMs: safeCold,
		warmMedianMs: computeMedian(clamped),
		p95Ms: computePercentile(clamped, 95),
		warmMinMs,
		warmMaxMs,
		warmSamplesMs: clamped,
	};
}

function measureOperation(fn, config) {
	const coldStart = performance.now();
	let lastOutput = fn();
	const coldEnd = performance.now();
	const coldMs = Math.max(0, coldEnd - coldStart);

	for (let i = 0; i < config.warmupRuns; i++) {
		lastOutput = fn();
	}

	const warmSamplesMs = [];
	for (let i = 0; i < config.warmRuns; i++) {
		const start = performance.now();
		lastOutput = fn();
		const end = performance.now();
		warmSamplesMs.push(Math.max(0, end - start));
	}

	return {
		stats: computeTimingStats(coldMs, warmSamplesMs),
		output: lastOutput,
		outputBytes: Buffer.byteLength(lastOutput, 'utf8'),
	};
}

function buildOutputByteTarget(bytes, baselineBytes) {
	const deltaBytes = bytes - baselineBytes;
	const deltaPercent =
		baselineBytes > 0
			? Math.round((deltaBytes / baselineBytes) * 1000) / 10
			: 0;
	return {
		bytes,
		deltaBytes,
		deltaPercent,
	};
}

function usageText() {
	return [
		'Usage: node scripts/bench-node.mjs [options]',
		'',
		'Options:',
		'  --json                 Print full JSON benchmark report to stdout',
		'  --out <path>           Write JSON benchmark report to <path>',
		`  --seed <number>        Seed for large 64-file fixture (default: ${DEFAULT_LARGE_SEED})`,
		'  --warm-runs <number>   Timed warm iterations per operation (default: 25, >= 1)',
		'  --warmup-runs <number> Untimed warm-up iterations per operation (default: 5, >= 0)',
		'  --help, -h             Show this usage message and exit 0',
	].join('\n');
}

function parseIntegerOption(flagName, rawValue, minValue) {
	if (rawValue === undefined || rawValue.startsWith('-')) {
		throw new Error(`Missing value for ${flagName}`);
	}
	const parsed = Number(rawValue);
	if (!Number.isInteger(parsed) || parsed < minValue) {
		throw new Error(
			`Invalid value for ${flagName}: "${rawValue}". Expected an integer >= ${minValue}.`,
		);
	}
	return parsed;
}

export function parseCliArgs(argv) {
	const options = {
		json: false,
		out: null,
		seed: DEFAULT_LARGE_SEED,
		warmRuns: 25,
		warmupRuns: 5,
		help: false,
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--help' || arg === '-h') {
			options.help = true;
		} else if (arg === '--json') {
			options.json = true;
		} else if (arg === '--out') {
			const value = argv[++i];
			if (!value || value.startsWith('-')) {
				throw new Error('Missing value for --out');
			}
			options.out = value;
		} else if (arg === '--seed') {
			options.seed = parseIntegerOption('--seed', argv[++i], 0) >>> 0;
		} else if (arg === '--warm-runs') {
			options.warmRuns = parseIntegerOption('--warm-runs', argv[++i], 1);
		} else if (arg === '--warmup-runs') {
			options.warmupRuns = parseIntegerOption('--warmup-runs', argv[++i], 0);
		} else {
			throw new Error(`Unknown option: ${arg}`);
		}
	}

	return options;
}

function readFilesRecursively(baseDir, currentDir = baseDir, acc = {}) {
	const entries = fs.readdirSync(currentDir, { withFileTypes: true });
	for (const entry of entries) {
		const fullPath = path.join(currentDir, entry.name);
		if (entry.isDirectory()) {
			readFilesRecursively(baseDir, fullPath, acc);
		} else if (entry.isFile() && entry.name.endsWith('.wgsl')) {
			const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
			acc[relPath] = fs.readFileSync(fullPath, 'utf8');
		}
	}
	return acc;
}

function summarizeFixture(scenario) {
	const keys = Object.keys(scenario.fixtures).sort();
	let inputBytes = 0;
	let lineCount = 0;
	let includeCount = 0;

	for (const key of keys) {
		const content = scenario.fixtures[key];
		inputBytes += Buffer.byteLength(content, 'utf8');
		const lines = content.split(/\r\n|\r|\n/);
		lineCount += lines.length;
		for (const line of lines) {
			if (INCLUDE_DIRECTIVE_PATTERN.test(line)) {
				includeCount += 1;
			}
		}
	}

	const summary = {
		id: scenario.id,
		name: scenario.name,
		description: scenario.description,
		fileCount: keys.length,
		inputBytes,
		lineCount,
		includeCount,
		hasIncludes: scenario.hasIncludes,
	};

	if (scenario.seed !== undefined) {
		summary.seed = scenario.seed;
	}

	return summary;
}

function loadScenariosFromDisk(repoRoot, seed) {
	const fixturesRoot = path.join(repoRoot, 'site', 'benchmarks', 'fixtures');
	const smallMain = fs.readFileSync(
		path.join(fixturesRoot, 'small', 'main.wgsl'),
		'utf8',
	);
	const mediumFiles = readFilesRecursively(path.join(fixturesRoot, 'medium'));
	const largePreamble = fs.readFileSync(
		path.join(fixturesRoot, 'large', 'preamble.wgsl'),
		'utf8',
	);
	const largeGraph = generateLargeGraphNode({
		seed,
		preamble: largePreamble,
	});

	return [
		{
			id: 'small',
			name: 'Small',
			description:
				'Single-file WGSL+ shader (~100 lines) with macros, conditionals, and zero #include directives.',
			fixtures: { 'main.wgsl': smallMain },
			entry: 'main.wgsl',
			hasIncludes: false,
		},
		{
			id: 'medium',
			name: 'Medium',
			description:
				'12-file shallow #include tree with diamond header reuse and mixed #define/#ifdef/#if branches.',
			fixtures: mediumFiles,
			entry: 'main.wgsl',
			hasIncludes: true,
		},
		{
			id: 'large',
			name: 'Large',
			description:
				'64-file deterministic seeded DAG with diamond includes, nested conditionals, and macro-heavy headers.',
			fixtures: largeGraph.files,
			entry: largeGraph.entry,
			hasIncludes: true,
			seed: largeGraph.seed,
		},
	];
}

function materializeScenario(baseDir, scenario) {
	const scenarioDir = path.join(baseDir, scenario.id);
	const keys = Object.keys(scenario.fixtures);
	for (const relPath of keys) {
		const targetPath = path.join(scenarioDir, relPath);
		fs.mkdirSync(path.dirname(targetPath), { recursive: true });
		fs.writeFileSync(targetPath, scenario.fixtures[relPath], 'utf8');
	}
	return path.join(scenarioDir, scenario.entry);
}

async function loadBuiltLibrary(repoRoot) {
	const distPath = path.join(repoRoot, 'dist', 'index.js');
	if (!fs.existsSync(distPath)) {
		throw new Error(
			'Built library not found at dist/index.js. Run "npm run build" first.',
		);
	}
	const mod = await import(pathToFileURL(distPath).href);
	const compile = mod.compile || (mod.default && mod.default.compile);
	const advanced = mod.advanced || (mod.default && mod.default.advanced);
	if (typeof compile !== 'function' || !advanced) {
		throw new Error(
			'Invalid dist/index.js exports: expected compile and advanced.',
		);
	}
	return { compile, advanced };
}

/**
 * Runs the full Node.js benchmark suite against the built library in `dist/index.js`.
 */
export async function runNodeBenchmarks(options = {}) {
	const repoRoot = options.repoRoot || REPO_ROOT;
	const seed =
		options.seed !== undefined ? options.seed >>> 0 : DEFAULT_LARGE_SEED;
	const config = {
		coldRuns: 1,
		warmupRuns: options.warmupRuns !== undefined ? options.warmupRuns : 5,
		warmRuns: options.warmRuns !== undefined ? options.warmRuns : 25,
	};

	const pkgPath = path.join(repoRoot, 'package.json');
	const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
	const { compile, advanced } = await loadBuiltLibrary(repoRoot);
	const scenarios = loadScenariosFromDisk(repoRoot, seed);

	const cpus = os.cpus();
	const environment = {
		libraryVersion: pkg.version,
		nodeVersion: process.version,
		platform: process.platform,
		arch: process.arch,
		cpuModel: cpus && cpus.length > 0 ? cpus[0].model : 'unknown',
		cpuCount: cpus ? cpus.length : 0,
		runtime: 'node',
	};

	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-bench-'));
	try {
		const results = [];

		for (const scenario of scenarios) {
			const entryPath = materializeScenario(tmpDir, scenario);
			const outFilePath = path.join(tmpDir, `${scenario.id}-out.wgsl`);

			const preLinkedSource = scenario.hasIncludes
				? advanced.link([entryPath])
				: scenario.fixtures[scenario.entry];

			const preprocessRun = measureOperation(
				() => advanced.preprocess(preLinkedSource),
				config,
			);

			const linkPreprocessRun = measureOperation(
				() => advanced.preprocess(advanced.link([entryPath])),
				config,
			);

			const compileMemRun = measureOperation(
				() => compile({ input: entryPath, format: 'wgsl' }).code,
				config,
			);

			const compileDiskRun = measureOperation(
				() => compile({ input: entryPath, output: outFilePath }).code,
				config,
			);

			const wgslCode = compile({ input: entryPath, format: 'wgsl' }).code;
			const jsEsmCode = compile({
				input: entryPath,
				format: 'js',
				exportType: 'esm',
			}).code;
			const tsCode = compile({ input: entryPath, format: 'ts' }).code;
			const minifiedCode = compile({
				input: entryPath,
				format: 'wgsl',
				minify: true,
			}).code;
			const obfuscatedCode = compile({
				input: entryPath,
				format: 'wgsl',
				obfuscate: true,
			}).code;

			const wgslBytes = Buffer.byteLength(wgslCode, 'utf8');
			const outputBytes = {
				wgsl: { bytes: wgslBytes, deltaBytes: 0, deltaPercent: 0 },
				jsEsm: buildOutputByteTarget(
					Buffer.byteLength(jsEsmCode, 'utf8'),
					wgslBytes,
				),
				ts: buildOutputByteTarget(Buffer.byteLength(tsCode, 'utf8'), wgslBytes),
				minified: buildOutputByteTarget(
					Buffer.byteLength(minifiedCode, 'utf8'),
					wgslBytes,
				),
				obfuscated: buildOutputByteTarget(
					Buffer.byteLength(obfuscatedCode, 'utf8'),
					wgslBytes,
				),
			};

			results.push({
				fixture: summarizeFixture(scenario),
				operations: {
					preprocess: {
						operation: 'advanced.preprocess',
						label: 'advanced.preprocess',
						stats: preprocessRun.stats,
						outputBytes: preprocessRun.outputBytes,
					},
					linkPreprocess: {
						operation: 'advanced.link+preprocess',
						label: 'advanced.link + advanced.preprocess',
						stats: linkPreprocessRun.stats,
						outputBytes: linkPreprocessRun.outputBytes,
					},
					compileMemory: {
						operation: 'compile-memory',
						label: 'compile (memory)',
						stats: compileMemRun.stats,
						outputBytes: compileMemRun.outputBytes,
					},
					compileDisk: {
						operation: 'compile-disk',
						label: 'compile (disk output)',
						stats: compileDiskRun.stats,
						outputBytes: compileDiskRun.outputBytes,
					},
				},
				outputBytes,
			});
		}

		return {
			schemaVersion: 1,
			timestamp: new Date().toISOString(),
			config,
			environment,
			results,
		};
	} finally {
		fs.rmSync(tmpDir, { recursive: true, force: true });
	}
}

function formatMs(ms) {
	return ms < 0.01 ? '<0.01 ms' : `${ms.toFixed(2)} ms`;
}

function formatReportTable(report) {
	const lines = [];
	const env = report.environment;
	lines.push(
		`wgsl-plus v${env.libraryVersion} Node.js Benchmarks (${env.nodeVersion}, ${env.platform}/${env.arch}, ${env.cpuCount}x ${env.cpuModel})`,
	);
	lines.push(
		`Config: cold=${report.config.coldRuns}, warmup=${report.config.warmupRuns}, warm=${report.config.warmRuns}`,
	);
	lines.push('');
	lines.push('Throughput:');
	lines.push(
		'Fixture   | Operation                           | Cold       | Median     | p95        | Output B',
	);
	lines.push(
		'----------|-------------------------------------|------------|------------|------------|---------',
	);

	for (const res of report.results) {
		const ops = [
			res.operations.preprocess,
			res.operations.linkPreprocess,
			res.operations.compileMemory,
			res.operations.compileDisk,
		];
		for (const op of ops) {
			lines.push(
				`${res.fixture.name.padEnd(9)} | ${op.label.padEnd(35)} | ${formatMs(op.stats.coldMs).padEnd(10)} | ${formatMs(op.stats.warmMedianMs).padEnd(10)} | ${formatMs(op.stats.p95Ms).padEnd(10)} | ${String(op.outputBytes)}`,
			);
		}
	}

	lines.push('');
	lines.push('UTF-8 Output Bytes:');
	lines.push(
		'Fixture   | WGSL       | JS (ESM)   | TS         | Minified   | Obfuscated',
	);
	lines.push(
		'----------|------------|------------|------------|------------|-----------',
	);
	for (const res of report.results) {
		const b = res.outputBytes;
		lines.push(
			`${res.fixture.name.padEnd(9)} | ${String(b.wgsl.bytes).padEnd(10)} | ${String(b.jsEsm.bytes).padEnd(10)} | ${String(b.ts.bytes).padEnd(10)} | ${String(b.minified.bytes).padEnd(10)} | ${String(b.obfuscated.bytes)}`,
		);
	}

	return lines.join('\n');
}

async function main() {
	let options;
	try {
		options = parseCliArgs(process.argv.slice(2));
	} catch (err) {
		process.stderr.write(`Error: ${err.message}\n\n${usageText()}\n`);
		process.exitCode = 1;
		return;
	}

	if (options.help) {
		process.stdout.write(`${usageText()}\n`);
		return;
	}

	try {
		const report = await runNodeBenchmarks({
			seed: options.seed,
			warmRuns: options.warmRuns,
			warmupRuns: options.warmupRuns,
		});

		const jsonText = `${JSON.stringify(report, null, 2)}\n`;

		if (options.out) {
			const outPath = path.resolve(options.out);
			fs.mkdirSync(path.dirname(outPath), { recursive: true });
			fs.writeFileSync(outPath, jsonText, 'utf8');
		}

		if (options.json) {
			process.stdout.write(jsonText);
		} else {
			process.stdout.write(`${formatReportTable(report)}\n`);
		}
	} catch (err) {
		process.stderr.write(`${err.message}\n`);
		process.exitCode = 1;
	}
}

if (
	process.argv[1] &&
	fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
	main();
}
