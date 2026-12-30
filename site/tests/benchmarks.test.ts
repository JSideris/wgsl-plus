import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { advanced, compile } from '../../src/index';
import preprocessWgsl from '../../src/tools/preprocessing/preprocess-wgsl';
import {
	DEFAULT_LARGE_FILE_COUNT,
	DEFAULT_LARGE_SEED,
	generateLargeFixtureGraph,
} from '../benchmarks/fixtures/large-generator';
import {
	computeMedian,
	computePercentile,
	computeTimingStats,
	DEFAULT_BENCHMARK_CONFIG,
	formatBytes,
	formatDelta,
	formatMs,
	measureOperation,
	measureOutputBytes,
	runBenchmarkSuite,
	runScenarioBenchmark,
	utf8ByteLength,
} from '../benchmarks/runners';
import {
	createBenchmarkScenarios,
	normalizeBenchmarkFixtureGlobMap,
	summarizeScenario,
	type BenchmarkScenario,
} from '../benchmarks/scenarios';
import { BRAND, FOOTER_META, NAV_LINKS } from '../components/chrome';
import { linkInMemory } from '../utils/browser-link';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(REPO_ROOT, 'site');
const FIXTURES_ROOT = path.join(SITE_DIR, 'benchmarks', 'fixtures');
const BENCH_NODE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'bench-node.mjs');

function loadDiskFixtureGlobMap(fixturesRoot: string): Record<string, string> {
	const result: Record<string, string> = {};

	const walk = (currentDir: string): void => {
		const entries = fs.readdirSync(currentDir, { withFileTypes: true });
		for (let i = 0; i < entries.length; i += 1) {
			const entry = entries[i];
			const fullPath = path.join(currentDir, entry.name);
			if (entry.isDirectory()) {
				walk(fullPath);
			} else if (entry.isFile() && entry.name.endsWith('.wgsl')) {
				const relPosix = path
					.relative(fixturesRoot, fullPath)
					.replace(/\\/g, '/');
				result[`./benchmarks/fixtures/${relPosix}`] = fs.readFileSync(
					fullPath,
					'utf8',
				);
			}
		}
	};

	walk(fixturesRoot);
	return result;
}

function materializeScenario(
	tempDir: string,
	scenario: BenchmarkScenario,
): string {
	const scenarioDir = path.join(tempDir, scenario.id);
	const keys = Object.keys(scenario.fixtures);
	for (let i = 0; i < keys.length; i += 1) {
		const relPath = keys[i];
		const segments = relPath
			.replace(/\\/g, '/')
			.split('/')
			.filter((segment) => segment.length > 0);
		const target = path.join(scenarioDir, ...segments);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, scenario.fixtures[relPath], 'utf8');
	}
	return path.join(scenarioDir, scenario.entry);
}

function extractUrls(html: string): string[] {
	const urls: string[] = [];
	const regex = /\b(?:href|src)="([^"]+)"/g;
	let match: RegExpExecArray | null;
	while ((match = regex.exec(html)) !== null) {
		urls.push(match[1]);
	}
	return urls;
}

describe('Benchmarks fixtures, timing engine, Node parity, and UI contracts', () => {
	let rawDiskGlobMap: Record<string, string> = {};
	let normalizedFixtures: Record<string, string> = {};
	let scenarios: readonly BenchmarkScenario[] = [];

	beforeAll(() => {
		rawDiskGlobMap = loadDiskFixtureGlobMap(FIXTURES_ROOT);
		normalizedFixtures = normalizeBenchmarkFixtureGlobMap(rawDiskGlobMap);
		scenarios = createBenchmarkScenarios(normalizedFixtures);
	});

	describe('Group 1: fixture inventory, normalization, and deterministic large graph generation', () => {
		test('normalizes Vite glob and filesystem keys across path prefix variants', () => {
			const normalized = normalizeBenchmarkFixtureGlobMap({
				'./benchmarks/fixtures/small/main.wgsl': 'small',
				'site/benchmarks/fixtures/medium/main.wgsl': 'medium',
				'/benchmarks/fixtures/large/preamble.wgsl': 'large',
				'.\\benchmarks\\fixtures\\medium\\common\\math.wgsl': 'math',
				'///custom/entry.wgsl': 'custom',
			});

			expect(normalized).toEqual({
				'small/main.wgsl': 'small',
				'medium/main.wgsl': 'medium',
				'large/preamble.wgsl': 'large',
				'medium/common/math.wgsl': 'math',
				'custom/entry.wgsl': 'custom',
			});
		});

		test('throws descriptive errors when required benchmark fixtures are missing', () => {
			expect(() => createBenchmarkScenarios({})).toThrow(
				/Missing required benchmark fixture: small\/main\.wgsl/,
			);

			expect(() =>
				createBenchmarkScenarios({
					'small/main.wgsl': '// small',
				}),
			).toThrow(/Missing required benchmark fixture: medium\/main\.wgsl/);

			expect(() =>
				createBenchmarkScenarios({
					'small/main.wgsl': '// small',
					'medium/main.wgsl': '// medium',
				}),
			).toThrow(/Missing required benchmark fixture subfiles under medium\//);

			expect(() =>
				createBenchmarkScenarios({
					'small/main.wgsl': '// small',
					'medium/main.wgsl': '// medium',
					'medium/config.wgsl': '// config',
				}),
			).toThrow(/Missing required benchmark fixture: large\/preamble\.wgsl/);
		});

		test('satisfies small, medium, and large fixture shape invariants', () => {
			expect(scenarios).toHaveLength(3);
			expect(scenarios.map((s) => s.id)).toEqual(['small', 'medium', 'large']);

			const [small, medium, large] = scenarios;
			const smallSummary = summarizeScenario(small);
			const mediumSummary = summarizeScenario(medium);
			const largeSummary = summarizeScenario(large);

			// Small: single file, 80-120 lines (within 50-150 range), zero #include
			expect(smallSummary.fileCount).toBe(1);
			expect(smallSummary.lineCount).toBeGreaterThanOrEqual(50);
			expect(smallSummary.lineCount).toBeLessThanOrEqual(150);
			expect(smallSummary.lineCount).toBeGreaterThanOrEqual(80);
			expect(smallSummary.lineCount).toBeLessThanOrEqual(120);
			expect(smallSummary.includeCount).toBe(0);
			expect(smallSummary.hasIncludes).toBe(false);
			expect(smallSummary.inputBytes).toBeGreaterThan(0);

			const smallSource = small.fixtures[small.entry];
			expect(smallSource).toContain('#define ');
			expect(smallSource).toMatch(/#(?:if|ifdef)\b/);
			expect(smallSource).toContain('#binding ');
			expect(smallSource).toContain('#entrypoint ');

			// Medium: 12 files (within 10-20), shallow include tree, mixed #define/#ifdef/#if
			expect(mediumSummary.fileCount).toBe(12);
			expect(mediumSummary.fileCount).toBeGreaterThanOrEqual(10);
			expect(mediumSummary.fileCount).toBeLessThanOrEqual(20);
			expect(mediumSummary.hasIncludes).toBe(true);
			expect(mediumSummary.includeCount).toBeGreaterThan(0);
			expect(mediumSummary.inputBytes).toBeGreaterThan(smallSummary.inputBytes);

			const mediumAllSource = Object.keys(medium.fixtures)
				.map((k) => medium.fixtures[k])
				.join('\n');
			expect(mediumAllSource).toContain('#define ');
			expect(mediumAllSource).toContain('#ifdef ');
			expect(mediumAllSource).toMatch(/#if\s+/);

			// Large: 64 files (within 50-100), deterministic seed, diamond includes, nested conditionals, #if 0 inactive includes
			expect(largeSummary.fileCount).toBe(DEFAULT_LARGE_FILE_COUNT);
			expect(largeSummary.fileCount).toBe(64);
			expect(largeSummary.fileCount).toBeGreaterThanOrEqual(50);
			expect(largeSummary.fileCount).toBeLessThanOrEqual(100);
			expect(largeSummary.hasIncludes).toBe(true);
			expect(largeSummary.seed).toBe(DEFAULT_LARGE_SEED);
			expect(largeSummary.includeCount).toBeGreaterThan(50);

			// Verify diamond includes (same target included by multiple files)
			const includeTargetCounts: Record<string, number> = {};
			const largeKeys = Object.keys(large.fixtures);
			let hasNestedConditionals = false;
			let hasInactiveIncludeBranch = false;
			let macroHeaderCount = 0;

			for (let i = 0; i < largeKeys.length; i += 1) {
				const key = largeKeys[i];
				const content = large.fixtures[key];
				const matches = content.match(/#include\s+"([^"]+)"/g) ?? [];
				for (let j = 0; j < matches.length; j += 1) {
					const targetMatch = matches[j].match(/"([^"]+)"/);
					if (targetMatch) {
						const target = targetMatch[1];
						includeTargetCounts[target] =
							(includeTargetCounts[target] || 0) + 1;
					}
				}
				if (
					content.indexOf('#ifdef ENABLE_DETAIL_PASS') !== -1 &&
					content.indexOf('#if LARGE_GRAPH_TIER >= 2') !== -1
				) {
					hasNestedConditionals = true;
				}
				if (content.indexOf('#if 0\n#include ') !== -1) {
					hasInactiveIncludeBranch = true;
				}
				if (
					key.indexOf('headers/') === 0 &&
					(content.match(/#define /g) ?? []).length >= 3
				) {
					macroHeaderCount += 1;
				}
			}

			const diamondTargets = Object.keys(includeTargetCounts).filter(
				(target) => includeTargetCounts[target] >= 2,
			);
			expect(diamondTargets.length).toBeGreaterThan(0);
			expect(hasNestedConditionals).toBe(true);
			expect(hasInactiveIncludeBranch).toBe(true);
			expect(macroHeaderCount).toBeGreaterThanOrEqual(8);
		});

		test('generateLargeFixtureGraph is byte-for-byte deterministic, seed-sensitive, and scales fileCount cleanly', () => {
			const graphA = generateLargeFixtureGraph();
			const graphB = generateLargeFixtureGraph();
			expect(graphA).toEqual(graphB);
			expect(graphA.seed).toBe(DEFAULT_LARGE_SEED);
			expect(graphA.fileCount).toBe(64);
			expect(graphA.entry).toBe('main.wgsl');
			expect(Object.keys(graphA.files)).toHaveLength(64);

			const graphAltSeed = generateLargeFixtureGraph({ seed: 0x12345678 });
			expect(graphAltSeed.seed).toBe(0x12345678);
			expect(graphAltSeed.fileCount).toBe(64);
			expect(graphAltSeed.entry).toBe('main.wgsl');
			expect(Object.keys(graphAltSeed.files)).toHaveLength(64);
			expect(graphAltSeed.files).not.toEqual(graphA.files);

			const graph20 = generateLargeFixtureGraph({ fileCount: 20 });
			expect(graph20.fileCount).toBe(20);
			expect(Object.keys(graph20.files)).toHaveLength(20);

			const graphClamped = generateLargeFixtureGraph({ fileCount: 3 });
			expect(graphClamped.fileCount).toBe(10);
			expect(Object.keys(graphClamped.files)).toHaveLength(10);
		});

		test('createBenchmarkScenarios allocates fresh fixture maps per invocation', () => {
			const first = createBenchmarkScenarios(normalizedFixtures);
			const second = createBenchmarkScenarios(normalizedFixtures);

			first[0].fixtures['main.wgsl'] = '// mutated small';
			first[1].fixtures['main.wgsl'] = '// mutated medium';
			first[2].fixtures['main.wgsl'] = '// mutated large';

			expect(second[0].fixtures['main.wgsl']).not.toBe('// mutated small');
			expect(second[1].fixtures['main.wgsl']).not.toBe('// mutated medium');
			expect(second[2].fixtures['main.wgsl']).not.toBe('// mutated large');
		});
	});

	describe('Group 2: timing, percentiles, UTF-8 byte length, and formatting utilities', () => {
		test('computeMedian handles odd, even, unsorted, single, and empty arrays without mutating input', () => {
			expect(computeMedian([])).toBe(0);
			expect(computeMedian([42])).toBe(42);

			const oddUnsorted = [9, 1, 5, 3, 7];
			const oddSnapshot = oddUnsorted.slice();
			expect(computeMedian(oddUnsorted)).toBe(5);
			expect(oddUnsorted).toEqual(oddSnapshot);

			const evenUnsorted = [10, 2, 8, 4];
			const evenSnapshot = evenUnsorted.slice();
			expect(computeMedian(evenUnsorted)).toBe(6);
			expect(evenUnsorted).toEqual(evenSnapshot);
		});

		test('computePercentile calculates nearest-rank p95, p50, boundaries, and clamping without mutating input', () => {
			expect(computePercentile([], 95)).toBe(0);

			const samples25 = [
				17, 3, 25, 11, 1, 19, 8, 14, 22, 5, 24, 2, 16, 9, 20, 6, 13, 23, 4, 15,
				10, 21, 7, 18, 12,
			];
			const snapshot = samples25.slice();

			// Nearest-rank index for n=25, p=95: ceil(0.95 * 25) - 1 = 23 -> 24th smallest = 24
			expect(computePercentile(samples25, 95)).toBe(24);
			expect(computePercentile(samples25, 50)).toBe(computeMedian(samples25));
			expect(computePercentile(samples25, 0)).toBe(1);
			expect(computePercentile(samples25, 100)).toBe(25);
			expect(computePercentile(samples25, -10)).toBe(1);
			expect(computePercentile(samples25, 150)).toBe(25);
			expect(samples25).toEqual(snapshot);
		});

		test('measureOperation runs exact cold + warmup + warm iterations and computes exact stats', () => {
			const timestamps: number[] = [];
			// Cold run (1): delta = 50ms
			timestamps.push(100, 150);
			// Warm runs (25): deltas = 1..25ms
			let cursor = 1000;
			for (let i = 1; i <= 25; i += 1) {
				timestamps.push(cursor);
				cursor += i;
				timestamps.push(cursor);
			}

			let clockIdx = 0;
			const mockNow = (): number => {
				const value = timestamps[clockIdx];
				clockIdx += 1;
				return value;
			};

			let callCount = 0;
			const result = measureOperation(
				() => {
					callCount += 1;
					return 'fn main() {}';
				},
				DEFAULT_BENCHMARK_CONFIG,
				mockNow,
			);

			expect(callCount).toBe(1 + 5 + 25);
			expect(clockIdx).toBe(timestamps.length);
			expect(result.stats.coldMs).toBe(50);
			expect(result.stats.warmSamplesMs).toHaveLength(25);
			expect(result.stats.warmMinMs).toBe(1);
			expect(result.stats.warmMaxMs).toBe(25);
			expect(result.stats.warmMedianMs).toBe(13);
			expect(result.stats.p95Ms).toBe(24);
			expect(result.outputBytes).toBe(Buffer.byteLength('fn main() {}', 'utf8'));
		});

		test('clamps negative clock deltas to 0 and rejects invalid benchmark configs', () => {
			const backwardsTicks = [100, 90, 200, 180, 300, 305];
			let idx = 0;
			const result = measureOperation(
				() => 'ok',
				{ coldRuns: 1, warmupRuns: 0, warmRuns: 2 },
				() => backwardsTicks[idx++],
			);

			expect(result.stats.coldMs).toBe(0);
			expect(result.stats.warmSamplesMs).toEqual([0, 5]);
			expect(result.stats.warmMinMs).toBe(0);
			expect(result.stats.warmMaxMs).toBe(5);
			expect(computeTimingStats(-5, [-2, 4]).coldMs).toBe(0);

			expect(() =>
				measureOperation(() => 'x', { coldRuns: 0 }),
			).toThrow(/Invalid coldRuns/);
			expect(() =>
				measureOperation(() => 'x', { coldRuns: 1.5 }),
			).toThrow(/Invalid coldRuns/);
			expect(() =>
				measureOperation(() => 'x', { warmupRuns: -1 }),
			).toThrow(/Invalid warmupRuns/);
			expect(() =>
				measureOperation(() => 'x', { warmRuns: 0 }),
			).toThrow(/Invalid warmRuns/);
		});

		test('utf8ByteLength matches Buffer.byteLength across ASCII, multi-byte, surrogate pairs, and lone surrogates', () => {
			const cases = [
				'',
				'fn main() {}',
				'café résumé naïve',
				'a → b — c',
				'shader 🚀✨',
				'lone\uD800surrogate',
			];

			for (let i = 0; i < cases.length; i += 1) {
				const sample = cases[i];
				expect(utf8ByteLength(sample)).toBe(Buffer.byteLength(sample, 'utf8'));
			}
		});

		test('formatting helpers render ms, bytes, and signed deltas consistently', () => {
			expect(formatMs(0)).toBe('< 0.01 ms');
			expect(formatMs(0.005)).toBe('< 0.01 ms');
			expect(formatMs(0.01)).toBe('0.01 ms');
			expect(formatMs(12.345)).toBe('12.35 ms');

			expect(formatBytes(0)).toBe('0 B');
			expect(formatBytes(999)).toBe('999 B');
			expect(formatBytes(1234567)).toBe('1,234,567 B');

			expect(formatDelta({ bytes: 1000, deltaBytes: 0, deltaPercent: 0 })).toBe(
				'0 B (baseline)',
			);
			expect(
				formatDelta({ bytes: 1250, deltaBytes: 250, deltaPercent: 25 }),
			).toBe('+250 B (+25.0%)');
			expect(
				formatDelta({ bytes: 750, deltaBytes: -250, deltaPercent: -25 }),
			).toBe('-250 B (-25.0%)');
		});
	});

	describe('Group 3: live Node library parity across small, medium, and large fixtures', () => {
		let tempDir = '';

		beforeEach(() => {
			tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-bench-test-'));
		});

		afterEach(() => {
			if (tempDir) {
				fs.rmSync(tempDir, { recursive: true, force: true });
				tempDir = '';
			}
		});

		test.each(['small', 'medium', 'large'] as const)(
			'browser linkInMemory + preprocessWgsl and measureOutputBytes match Node library byte-for-byte for %s',
			(fixtureId) => {
				const scenario = scenarios.find((s) => s.id === fixtureId);
				expect(scenario).toBeDefined();
				const resolvedScenario = scenario as BenchmarkScenario;

				const entryPath = materializeScenario(tempDir, resolvedScenario);

				// Spy confirms linkInMemory runs before preprocessWgsl (zero active #include left)
				const activeIncludeInputs: string[] = [];
				const spyPreprocess = (code: string): string => {
					const linkedLines = code.split(/\r\n|\r|\n/);
					let inInactiveIf0 = false;
					for (let i = 0; i < linkedLines.length; i += 1) {
						const trimmed = linkedLines[i].trim();
						if (trimmed === '#if 0') {
							inInactiveIf0 = true;
						} else if (trimmed === '#endif' && inInactiveIf0) {
							inInactiveIf0 = false;
						} else if (!inInactiveIf0 && /^#include\s+"/.test(trimmed)) {
							activeIncludeInputs.push(trimmed);
						}
					}
					return preprocessWgsl(code);
				};

				const result = runScenarioBenchmark(
					resolvedScenario,
					spyPreprocess,
					{ coldRuns: 1, warmupRuns: 1, warmRuns: 3 },
				);

				expect(activeIncludeInputs).toEqual([]);
				expect(result.fixture.id).toBe(fixtureId);
				expect(result.operations.preprocess.operation).toBe('preprocess');
				expect(result.operations.linkPreprocess.operation).toBe(
					'link-preprocess',
				);
				expect(result.operations.preprocess.stats.warmSamplesMs).toHaveLength(3);
				expect(
					result.operations.linkPreprocess.stats.warmSamplesMs,
				).toHaveLength(3);

				const browserPreprocessed = preprocessWgsl(
					linkInMemory(resolvedScenario.fixtures, resolvedScenario.entry),
				);
				const nodePreprocessed = advanced.preprocess(advanced.link([entryPath]));
				expect(browserPreprocessed).toBe(nodePreprocessed);

				const byteComparison = measureOutputBytes(browserPreprocessed);
				expect(result.outputBytes).toEqual(byteComparison);

				const nodeWgslBytes = Buffer.byteLength(
					compile({ input: entryPath, format: 'wgsl' }).code,
					'utf8',
				);
				const nodeJsEsmBytes = Buffer.byteLength(
					compile({ input: entryPath, format: 'js', exportType: 'esm' }).code,
					'utf8',
				);
				const nodeTsBytes = Buffer.byteLength(
					compile({ input: entryPath, format: 'ts' }).code,
					'utf8',
				);
				const nodeMinifiedBytes = Buffer.byteLength(
					compile({ input: entryPath, format: 'wgsl', minify: true }).code,
					'utf8',
				);
				const nodeObfuscatedBytes = Buffer.byteLength(
					compile({ input: entryPath, format: 'wgsl', obfuscate: true }).code,
					'utf8',
				);

				expect(byteComparison.wgsl.bytes).toBe(nodeWgslBytes);
				expect(byteComparison.jsEsm.bytes).toBe(nodeJsEsmBytes);
				expect(byteComparison.ts.bytes).toBe(nodeTsBytes);
				expect(byteComparison.minified.bytes).toBe(nodeMinifiedBytes);
				expect(byteComparison.obfuscated.bytes).toBe(nodeObfuscatedBytes);
				expect(byteComparison.minified.bytes).toBeLessThan(
					byteComparison.wgsl.bytes,
				);
				expect(byteComparison.obfuscated.bytes).toBeLessThan(
					byteComparison.wgsl.bytes,
				);
			},
		);

		test('runBenchmarkSuite emits valid BenchmarkSuiteReport schema with DEFAULT_BENCHMARK_CONFIG', () => {
			const smallScenario = scenarios[0];
			const report = runBenchmarkSuite(
				[smallScenario],
				preprocessWgsl,
				{
					libraryVersion: '1.1.0',
					userAgent: 'jest-test',
					hardwareConcurrency: 4,
					runtime: 'browser',
				},
				DEFAULT_BENCHMARK_CONFIG,
			);

			expect(report.schemaVersion).toBe(1);
			expect(Number.isNaN(Date.parse(report.timestamp))).toBe(false);
			expect(report.config).toEqual(DEFAULT_BENCHMARK_CONFIG);
			expect(report.environment).toEqual({
				libraryVersion: '1.1.0',
				userAgent: 'jest-test',
				hardwareConcurrency: 4,
				runtime: 'browser',
			});
			expect(report.results).toHaveLength(1);
			expect(
				report.results[0].operations.preprocess.stats.warmSamplesMs,
			).toHaveLength(25);
			expect(
				report.results[0].operations.linkPreprocess.stats.warmSamplesMs,
			).toHaveLength(25);
		});
	});

	describe('Group 4: Node.js benchmark script (scripts/bench-node.mjs) verification', () => {
		test('scripts/bench-node.mjs satisfies static CLI and library API contracts', () => {
			expect(fs.existsSync(BENCH_NODE_SCRIPT)).toBe(true);
			const source = fs.readFileSync(BENCH_NODE_SCRIPT, 'utf8');

			const requiredSnippets = [
				'compile(',
				'advanced.link(',
				'advanced.preprocess(',
				'performance.now()',
				'--json',
				'--out',
				'--seed',
				'--warm-runs',
				'--warmup-runs',
				'--help',
				'Built library not found at dist/index.js. Run "npm run build" first.',
			];
			for (let i = 0; i < requiredSnippets.length; i += 1) {
				expect(source).toContain(requiredSnippets[i]);
			}
		});

		test('CLI --help exits 0 and unknown flags exit 1 with stderr error', () => {
			const helpRun = spawnSync(process.execPath, [BENCH_NODE_SCRIPT, '--help'], {
				cwd: REPO_ROOT,
				encoding: 'utf8',
			});
			expect(helpRun.status).toBe(0);
			expect(helpRun.stdout).toContain('--json');
			expect(helpRun.stdout).toContain('--out');
			expect(helpRun.stdout).toContain('--seed');
			expect(helpRun.stdout).toContain('--warm-runs');
			expect(helpRun.stdout).toContain('--warmup-runs');

			const badFlagRun = spawnSync(
				process.execPath,
				[BENCH_NODE_SCRIPT, '--unknown-flag'],
				{
					cwd: REPO_ROOT,
					encoding: 'utf8',
				},
			);
			expect(badFlagRun.status).toBe(1);
			expect(badFlagRun.stderr).toContain('Unknown option: --unknown-flag');
		});

		test('exported Node helpers match TS generator/stats byte-for-byte and reject when dist/index.js is missing', () => {
			const tempNoDist = fs.mkdtempSync(
				path.join(os.tmpdir(), 'wgsl-plus-no-dist-'),
			);
			try {
				fs.copyFileSync(
					path.join(REPO_ROOT, 'package.json'),
					path.join(tempNoDist, 'package.json'),
				);

				const moduleUrl = pathToFileURL(BENCH_NODE_SCRIPT).href;
				const evalScript = [
					`import { generateLargeGraphNode, computeMedian, computePercentile, runNodeBenchmarks } from ${JSON.stringify(moduleUrl)};`,
					'const defaultGraph = generateLargeGraphNode();',
					'const customGraph = generateLargeGraphNode({ seed: 0x12345678 });',
					'const medianOdd = computeMedian([9, 1, 5, 3, 7]);',
					'const medianEven = computeMedian([10, 2, 8, 4]);',
					'const p95 = computePercentile([17,3,25,11,1,19,8,14,22,5,24,2,16,9,20,6,13,23,4,15,10,21,7,18,12], 95);',
					'let missingErr = "";',
					`try { await runNodeBenchmarks({ repoRoot: ${JSON.stringify(tempNoDist)} }); } catch (e) { missingErr = e.message; }`,
					'process.stdout.write(JSON.stringify({ defaultGraph, customGraph, medianOdd, medianEven, p95, missingErr }));',
				].join('\n');

				const probe = spawnSync(
					process.execPath,
					['--input-type=module', '-e', evalScript],
					{
						cwd: REPO_ROOT,
						encoding: 'utf8',
						maxBuffer: 10 * 1024 * 1024,
					},
				);

				expect(probe.status).toBe(0);
				const parsed = JSON.parse(probe.stdout) as {
					defaultGraph: ReturnType<typeof generateLargeFixtureGraph>;
					customGraph: ReturnType<typeof generateLargeFixtureGraph>;
					medianOdd: number;
					medianEven: number;
					p95: number;
					missingErr: string;
				};

				expect(parsed.defaultGraph).toEqual(generateLargeFixtureGraph());
				expect(parsed.customGraph).toEqual(
					generateLargeFixtureGraph({ seed: 0x12345678 }),
				);
				expect(parsed.medianOdd).toBe(computeMedian([9, 1, 5, 3, 7]));
				expect(parsed.medianEven).toBe(computeMedian([10, 2, 8, 4]));
				expect(parsed.p95).toBe(24);
				expect(parsed.missingErr).toBe(
					'Built library not found at dist/index.js. Run "npm run build" first.',
				);
			} finally {
				fs.rmSync(tempNoDist, { recursive: true, force: true });
			}
		});

		test('live CLI execution validates full report when dist/index.js exists or fails cleanly with exit 1 when absent', () => {
			const distIndexPath = path.join(REPO_ROOT, 'dist', 'index.js');

			if (!fs.existsSync(distIndexPath)) {
				const missingRun = spawnSync(
					process.execPath,
					[BENCH_NODE_SCRIPT, '--json'],
					{
						cwd: REPO_ROOT,
						encoding: 'utf8',
					},
				);
				expect(missingRun.status).toBe(1);
				expect(missingRun.stderr).toContain(
					'Built library not found at dist/index.js',
				);
				return;
			}

			const tempOutDir = fs.mkdtempSync(
				path.join(os.tmpdir(), 'wgsl-plus-bench-out-'),
			);
			const tempOutFile = path.join(tempOutDir, 'report.json');

			try {
				const run = spawnSync(
					process.execPath,
					[
						BENCH_NODE_SCRIPT,
						'--json',
						'--warm-runs',
						'2',
						'--warmup-runs',
						'1',
						'--out',
						tempOutFile,
					],
					{
						cwd: REPO_ROOT,
						encoding: 'utf8',
						maxBuffer: 10 * 1024 * 1024,
					},
				);

				expect(run.status).toBe(0);
				expect(fs.existsSync(tempOutFile)).toBe(true);
				const fileContents = fs.readFileSync(tempOutFile, 'utf8');
				expect(fileContents).toBe(run.stdout);

				const report = JSON.parse(run.stdout) as {
					schemaVersion: number;
					environment: { libraryVersion: string; runtime: string };
					results: Array<{
						fixture: { id: string };
						operations: {
							preprocess: { stats: { warmSamplesMs: number[] } };
							linkPreprocess: { stats: { warmSamplesMs: number[] } };
							compileMemory: { stats: { warmSamplesMs: number[] } };
							compileDisk: { stats: { warmSamplesMs: number[] } };
						};
						outputBytes: ReturnType<typeof measureOutputBytes>;
					}>;
				};

				expect(report.schemaVersion).toBe(1);
				expect(report.environment.libraryVersion).toBe('1.1.0');
				expect(report.environment.runtime).toBe('node');
				expect(report.results.map((r) => r.fixture.id)).toEqual([
					'small',
					'medium',
					'large',
				]);

				for (let i = 0; i < report.results.length; i += 1) {
					const entry = report.results[i];
					expect(entry.operations.preprocess.stats.warmSamplesMs).toHaveLength(
						2,
					);
					expect(
						entry.operations.linkPreprocess.stats.warmSamplesMs,
					).toHaveLength(2);
					expect(
						entry.operations.compileMemory.stats.warmSamplesMs,
					).toHaveLength(2);
					expect(entry.operations.compileDisk.stats.warmSamplesMs).toHaveLength(
						2,
					);

					const scenario = scenarios[i];
					const browserPreprocessed = preprocessWgsl(
						linkInMemory(scenario.fixtures, scenario.entry),
					);
					expect(entry.outputBytes).toEqual(
						measureOutputBytes(browserPreprocessed),
					);
				}
			} finally {
				fs.rmSync(tempOutDir, { recursive: true, force: true });
			}
		});
	});

	describe('Group 5: static HTML, CSS, TS contracts and module isolation', () => {
		test('site/benchmarks.html preserves Phase 1 chrome, relative URLs, UI hooks, and methodology honesty note', () => {
			const html = fs.readFileSync(
				path.join(SITE_DIR, 'benchmarks.html'),
				'utf8',
			);

			expect(html).toMatch(/<html\s+lang="en">/i);
			expect(html).toMatch(/<title>[^<]+<\/title>/i);
			expect(html).toMatch(
				/<meta[\s\S]*?name="description"[\s\S]*?content="[^"]+"/i,
			);
			expect(html).toContain('class="skip-link" href="#main-content"');
			expect(html).toContain('<body data-page="benchmarks">');
			expect(html).toContain(
				`<a class="brand-link" href="${BRAND.href}">${BRAND.label}</a>`,
			);

			for (let i = 0; i < NAV_LINKS.length; i += 1) {
				expect(html).toContain(`href="${NAV_LINKS[i].href}"`);
			}

			const currentMatches = html.match(/aria-current="page"/g) ?? [];
			expect(currentMatches).toHaveLength(1);
			expect(html).toMatch(
				/<a[^>]*href="benchmarks\.html"[^>]*aria-current="page"/,
			);

			expect(html).toContain(FOOTER_META.license);
			expect(html).toContain(FOOTER_META.copyrightYear);
			expect(html).toContain(FOOTER_META.author);
			expect(html).toContain(FOOTER_META.repoUrl);
			expect(html).toContain(FOOTER_META.issuesUrl);
			expect(html).toContain(FOOTER_META.npmUrl);
			expect(html).toContain(FOOTER_META.related.label);

			expect(html).toContain('href="./styles/site-base.css"');
			expect(html).toContain('href="./styles/benchmarks-styles.css"');
			expect(html).toContain(
				'<script type="module" src="./benchmarks.ts"></script>',
			);
			expect(html).not.toContain('./scripts/chrome-entry.ts');

			const urls = extractUrls(html);
			expect(urls.length).toBeGreaterThan(0);
			for (let i = 0; i < urls.length; i += 1) {
				const url = urls[i];
				if (
					url.startsWith('https://') ||
					url.startsWith('http://') ||
					url.startsWith('#')
				) {
					continue;
				}
				expect(url.startsWith('/')).toBe(false);
			}

			const requiredSnippets = [
				'id="bench-run-btn"',
				'id="bench-download-btn"',
				'id="bench-status"',
				'aria-live="polite"',
				'id="bench-env"',
				'id="bench-fixtures"',
				'id="bench-throughput-table"',
				'id="bench-throughput-tbody"',
				'id="bench-bytes-table"',
				'id="bench-bytes-tbody"',
				'id="bench-methodology"',
				'https://github.com/JSideris/wgsl-plus/blob/master/scripts/bench-node.mjs',
				'node scripts/bench-node.mjs',
			];
			for (let i = 0; i < requiredSnippets.length; i += 1) {
				expect(html).toContain(requiredSnippets[i]);
			}

			expect(html).toMatch(/exclude Node\.js filesystem \(<code>fs<\/code>\) I\/O/i);
		});

		test('site/styles/benchmarks-styles.css defines keyframes, reduced motion, focus visibility, and responsive breakpoints', () => {
			const css = fs.readFileSync(
				path.join(SITE_DIR, 'styles', 'benchmarks-styles.css'),
				'utf8',
			);

			expect(css).toContain('@keyframes bench-row-reveal');
			expect(css).toContain('@keyframes bench-bar-grow');
			expect(css).toContain(':focus-visible');

			expect(css).toContain('@media (prefers-reduced-motion: reduce)');
			const reducedMotionSection = css.slice(
				css.indexOf('@media (prefers-reduced-motion: reduce)'),
			);
			expect(reducedMotionSection).toContain('animation: none');
			expect(reducedMotionSection).toContain('transition: none');

			expect(css).toContain('@media (max-width: 768px)');
			const mobileStart = css.indexOf('@media (max-width: 768px)');
			const mobileEnd = css.indexOf('@media (prefers-reduced-motion: reduce)');
			const mobileSection = css.slice(mobileStart, mobileEnd);
			expect(mobileSection).toContain('min-height: 44px');

			expect(css).toContain(
				'@media (min-width: 769px) and (max-width: 1199px)',
			);

			expect(css).toContain('@media (min-width: 1200px)');
			const desktopStart = css.indexOf('@media (min-width: 1200px)');
			const desktopEnd = css.indexOf(
				'@media (min-width: 769px) and (max-width: 1199px)',
			);
			const desktopSection = css.slice(desktopStart, desktopEnd);
			expect(desktopSection).toContain('max-width: 1280px');
		});

		test('site/benchmarks.ts wires Vite glob, wgsl-plus-preprocess, package.json, chrome, suite runner, and JSON download', () => {
			const source = fs.readFileSync(
				path.join(SITE_DIR, 'benchmarks.ts'),
				'utf8',
			);

			expect(source).toMatch(
				/import\s+preprocessWgsl\s+from\s+['"]wgsl-plus-preprocess['"]/,
			);
			expect(source).toMatch(/import\s+pkg\s+from\s+['"]\.\.\/package\.json['"]/);
			expect(source).toContain('import.meta.glob<string>(');
			expect(source).toContain("'./benchmarks/fixtures/**/*.wgsl'");
			expect(source).toContain("query: '?raw'");

			const requiredTokens = [
				"mountChrome('benchmarks', document)",
				'normalizeBenchmarkFixtureGlobMap',
				'createBenchmarkScenarios',
				'summarizeScenario',
				'runBenchmarkSuite',
				'escapeHtml',
				'new Blob(',
				'URL.createObjectURL',
				'URL.revokeObjectURL',
				'is-revealed',
			];
			for (let i = 0; i < requiredTokens.length; i += 1) {
				expect(source).toContain(requiredTokens[i]);
			}
		});

		test('all 4 browser benchmark TS files import zero Node built-ins and zero Node-only src/ entrypoints', () => {
			const browserBenchmarkFiles = [
				'benchmarks.ts',
				'benchmarks/scenarios.ts',
				'benchmarks/runners.ts',
				'benchmarks/fixtures/large-generator.ts',
			];

			const forbiddenImportPatterns: readonly RegExp[] = [
				/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"](?:node:)?(?:fs|path|os|child_process|crypto|http|https|url|vm)(?:\/[^'"]*)?['"]/m,
				/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"]node:[^'"]+['"]/m,
				/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"][^'"]*src\/(?:index|advanced|compile|tools\/link|tools\/generate-output)(?:\.[jt]s)?['"]/m,
				/^\s*import\s*\(\s*['"](?:node:|fs|path|os|child_process|crypto|http|https|url|vm|[^'"]*src\/(?:index|advanced|compile|tools\/link|tools\/generate-output))/m,
				/\brequire\s*\(\s*['"](?:node:|fs|path|os|child_process|crypto|http|https|url|vm|[^'"]*src\/(?:index|advanced|compile|tools\/link|tools\/generate-output))/m,
			];

			for (let i = 0; i < browserBenchmarkFiles.length; i += 1) {
				const relPath = browserBenchmarkFiles[i];
				const source = fs.readFileSync(path.join(SITE_DIR, relPath), 'utf8');
				for (let j = 0; j < forbiddenImportPatterns.length; j += 1) {
					expect({
						file: relPath,
						patternIndex: j,
						matched: forbiddenImportPatterns[j].test(source),
					}).toEqual({
						file: relPath,
						patternIndex: j,
						matched: false,
					});
				}
			}
		});

		test('Jest-imported pure benchmark modules avoid Vite syntax, JSON imports, DOM globals, and ES2017+/ES2021+ methods', () => {
			const jestPureModules = [
				'benchmarks/fixtures/large-generator.ts',
				'benchmarks/scenarios.ts',
				'benchmarks/runners.ts',
			];

			const forbiddenTokens: readonly string[] = [
				'import.meta.glob',
				'?raw',
				"'wgsl-plus-preprocess'",
				'"wgsl-plus-preprocess"',
				".json'",
				'.json"',
				'window.',
				'document.',
				'Object.entries(',
				'Object.values(',
				'.replaceAll(',
				'.at(',
				'Object.hasOwn(',
			];

			for (let i = 0; i < jestPureModules.length; i += 1) {
				const relPath = jestPureModules[i];
				const source = fs
					.readFileSync(path.join(SITE_DIR, relPath), 'utf8')
					.replace(/\/\*[\s\S]*?\*\//g, '')
					.replace(/^\s*\/\/.*$/gm, '');
				for (let j = 0; j < forbiddenTokens.length; j += 1) {
					expect({
						file: relPath,
						token: forbiddenTokens[j],
						present: source.includes(forbiddenTokens[j]),
					}).toEqual({
						file: relPath,
						token: forbiddenTokens[j],
						present: false,
					});
				}
			}
		});
	});
});
