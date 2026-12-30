import { splitLines } from '../../src/source-origin';
import minify from '../../src/tools/minify';
import obfuscate from '../../src/tools/obfuscation/obfuscate';
import { linkInMemory } from '../utils/browser-link';
import { wrapOutput } from '../utils/wrap-output';
import {
	summarizeScenario,
	utf8ByteLength,
	type BenchmarkFixtureSummary,
	type BenchmarkScenario,
} from './scenarios';

export { utf8ByteLength };

export type PreprocessFn = (code: string) => string;
export type BenchmarkOperationId = 'preprocess' | 'link-preprocess';

export interface BenchmarkConfig {
	coldRuns: number;
	warmupRuns: number;
	warmRuns: number;
}

export interface TimingStats {
	coldMs: number;
	warmMedianMs: number;
	p95Ms: number;
	warmMinMs: number;
	warmMaxMs: number;
	warmSamplesMs: number[];
}

export interface OperationBenchmarkResult {
	operation: BenchmarkOperationId;
	label: string;
	stats: TimingStats;
	outputBytes: number;
}

export interface OutputByteTarget {
	bytes: number;
	deltaBytes: number;
	deltaPercent: number;
}

export interface OutputByteComparison {
	wgsl: OutputByteTarget;
	jsEsm: OutputByteTarget;
	ts: OutputByteTarget;
	minified: OutputByteTarget;
	obfuscated: OutputByteTarget;
}

export interface ScenarioBenchmarkResult {
	fixture: BenchmarkFixtureSummary;
	operations: {
		preprocess: OperationBenchmarkResult;
		linkPreprocess: OperationBenchmarkResult;
	};
	outputBytes: OutputByteComparison;
}

export interface BenchmarkEnvironment {
	libraryVersion: string;
	userAgent: string;
	hardwareConcurrency: number | null;
	runtime: 'browser' | 'node';
}

export interface BenchmarkSuiteReport {
	schemaVersion: 1;
	timestamp: string;
	config: BenchmarkConfig;
	environment: BenchmarkEnvironment;
	results: ScenarioBenchmarkResult[];
}

export const DEFAULT_BENCHMARK_CONFIG: Readonly<BenchmarkConfig> = {
	coldRuns: 1,
	warmupRuns: 5,
	warmRuns: 25,
};

const BINDING_DIRECTIVE_PATTERN = /^\s*#binding\s+"[^"]+"\s*(\/\/.*)?$/;
const ENTRYPOINT_DIRECTIVE_PATTERN = /^\s*#entrypoint\s+"[^"]+"\s*(\/\/.*)?$/;

function defaultNow(): number {
	if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
		return performance.now();
	}
	return Date.now();
}

function stripBindingDirectives(code: string): string {
	const lines = splitLines(code);
	const filtered: string[] = [];
	for (let i = 0; i < lines.length; i++) {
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

function resolveBenchmarkConfig(
	config?: Partial<BenchmarkConfig>,
): BenchmarkConfig {
	const coldRuns =
		config && config.coldRuns !== undefined
			? config.coldRuns
			: DEFAULT_BENCHMARK_CONFIG.coldRuns;
	const warmupRuns =
		config && config.warmupRuns !== undefined
			? config.warmupRuns
			: DEFAULT_BENCHMARK_CONFIG.warmupRuns;
	const warmRuns =
		config && config.warmRuns !== undefined
			? config.warmRuns
			: DEFAULT_BENCHMARK_CONFIG.warmRuns;

	if (!isFinite(coldRuns) || Math.floor(coldRuns) !== coldRuns || coldRuns < 1) {
		throw new Error(`Invalid coldRuns: ${String(coldRuns)}. Must be an integer >= 1.`);
	}
	if (
		!isFinite(warmupRuns) ||
		Math.floor(warmupRuns) !== warmupRuns ||
		warmupRuns < 0
	) {
		throw new Error(
			`Invalid warmupRuns: ${String(warmupRuns)}. Must be an integer >= 0.`,
		);
	}
	if (!isFinite(warmRuns) || Math.floor(warmRuns) !== warmRuns || warmRuns < 1) {
		throw new Error(`Invalid warmRuns: ${String(warmRuns)}. Must be an integer >= 1.`);
	}

	return {
		coldRuns,
		warmupRuns,
		warmRuns,
	};
}

/**
 * Computes the median of a numeric array without mutating the input.
 */
export function computeMedian(samples: readonly number[]): number {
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

/**
 * Computes the nearest-rank percentile (clamped to [0, 100]) without mutating
 * the input array.
 */
export function computePercentile(
	samples: readonly number[],
	percentile: number,
): number {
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

/**
 * Summarizes cold and warm timing samples into median, p95, min, and max,
 * clamping negative deltas to 0.
 */
export function computeTimingStats(
	coldMs: number,
	warmSamplesMs: readonly number[],
): TimingStats {
	const safeCold = coldMs > 0 ? coldMs : 0;
	const clampedSamples: number[] = [];
	let warmMinMs = 0;
	let warmMaxMs = 0;

	for (let i = 0; i < warmSamplesMs.length; i++) {
		const raw = warmSamplesMs[i];
		const val = raw > 0 ? raw : 0;
		clampedSamples.push(val);
		if (i === 0 || val < warmMinMs) {
			warmMinMs = val;
		}
		if (i === 0 || val > warmMaxMs) {
			warmMaxMs = val;
		}
	}

	return {
		coldMs: safeCold,
		warmMedianMs: computeMedian(clampedSamples),
		p95Ms: computePercentile(clampedSamples, 95),
		warmMinMs,
		warmMaxMs,
		warmSamplesMs: clampedSamples,
	};
}

/**
 * Executes cold, untimed warm-up, and timed warm runs for an operation.
 */
export function measureOperation(
	fn: () => string,
	config?: Partial<BenchmarkConfig>,
	nowFn?: () => number,
): { stats: TimingStats; output: string; outputBytes: number } {
	const resolved = resolveBenchmarkConfig(config);
	const clock = nowFn || defaultNow;

	let coldMs = 0;
	let lastOutput = '';

	for (let i = 0; i < resolved.coldRuns; i++) {
		const start = clock();
		lastOutput = fn();
		const end = clock();
		if (i === 0) {
			coldMs = Math.max(0, end - start);
		}
	}

	for (let i = 0; i < resolved.warmupRuns; i++) {
		lastOutput = fn();
	}

	const warmSamplesMs: number[] = [];
	for (let i = 0; i < resolved.warmRuns; i++) {
		const start = clock();
		lastOutput = fn();
		const end = clock();
		warmSamplesMs.push(Math.max(0, end - start));
	}

	return {
		stats: computeTimingStats(coldMs, warmSamplesMs),
		output: lastOutput,
		outputBytes: utf8ByteLength(lastOutput),
	};
}

function buildOutputByteTarget(
	bytes: number,
	baselineBytes: number,
): OutputByteTarget {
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

/**
 * Computes UTF-8 byte lengths across raw WGSL, JS (ESM), TS, minified WGSL,
 * and obfuscated WGSL outputs, matching `src/compile.ts` directive stripping.
 */
export function measureOutputBytes(
	preprocessedWgsl: string,
): OutputByteComparison {
	const strippedWgsl = stripBindingDirectives(preprocessedWgsl);
	const wgslBytes = utf8ByteLength(strippedWgsl);
	const jsEsmBytes = utf8ByteLength(wrapOutput(strippedWgsl, 'js', 'esm'));
	const tsBytes = utf8ByteLength(wrapOutput(strippedWgsl, 'ts'));
	const minifiedBytes = utf8ByteLength(minify(strippedWgsl));
	const obfuscatedBytes = utf8ByteLength(obfuscate(preprocessedWgsl));

	return {
		wgsl: {
			bytes: wgslBytes,
			deltaBytes: 0,
			deltaPercent: 0,
		},
		jsEsm: buildOutputByteTarget(jsEsmBytes, wgslBytes),
		ts: buildOutputByteTarget(tsBytes, wgslBytes),
		minified: buildOutputByteTarget(minifiedBytes, wgslBytes),
		obfuscated: buildOutputByteTarget(obfuscatedBytes, wgslBytes),
	};
}

/**
 * Benchmarks a single scenario across separate `preprocess` and
 * `link-preprocess` timers, plus UTF-8 output byte comparisons.
 */
export function runScenarioBenchmark(
	scenario: BenchmarkScenario,
	preprocessFn: PreprocessFn,
	config?: Partial<BenchmarkConfig>,
	nowFn?: () => number,
): ScenarioBenchmarkResult {
	const preLinkedSource = scenario.hasIncludes
		? linkInMemory(scenario.fixtures, scenario.entry)
		: scenario.fixtures[scenario.entry];

	const preprocessRun = measureOperation(
		() => preprocessFn(preLinkedSource),
		config,
		nowFn,
	);

	const linkPreprocessRun = measureOperation(
		() => preprocessFn(linkInMemory(scenario.fixtures, scenario.entry)),
		config,
		nowFn,
	);

	return {
		fixture: summarizeScenario(scenario),
		operations: {
			preprocess: {
				operation: 'preprocess',
				label: 'preprocessWgsl',
				stats: preprocessRun.stats,
				outputBytes: preprocessRun.outputBytes,
			},
			linkPreprocess: {
				operation: 'link-preprocess',
				label: 'linkInMemory + preprocessWgsl',
				stats: linkPreprocessRun.stats,
				outputBytes: linkPreprocessRun.outputBytes,
			},
		},
		outputBytes: measureOutputBytes(preprocessRun.output),
	};
}

/**
 * Runs all benchmark scenarios in order and returns a structured JSON report.
 */
export function runBenchmarkSuite(
	scenarios: readonly BenchmarkScenario[],
	preprocessFn: PreprocessFn,
	environment: BenchmarkEnvironment,
	config?: Partial<BenchmarkConfig>,
	nowFn?: () => number,
): BenchmarkSuiteReport {
	const resolvedConfig = resolveBenchmarkConfig(config);
	const results: ScenarioBenchmarkResult[] = [];

	for (let i = 0; i < scenarios.length; i++) {
		results.push(
			runScenarioBenchmark(scenarios[i], preprocessFn, resolvedConfig, nowFn),
		);
	}

	return {
		schemaVersion: 1,
		timestamp: new Date().toISOString(),
		config: resolvedConfig,
		environment,
		results,
	};
}

/**
 * Formats a millisecond duration consistently for display.
 */
export function formatMs(ms: number): string {
	if (ms < 0.01) {
		return '< 0.01 ms';
	}
	return `${ms.toFixed(2)} ms`;
}

function formatIntegerWithCommas(value: number): string {
	const rounded = Math.round(value);
	const sign = rounded < 0 ? '-' : '';
	const digits = String(Math.abs(rounded));
	const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
	return sign + grouped;
}

/**
 * Formats a byte count with deterministic comma grouping.
 */
export function formatBytes(bytes: number): string {
	return `${formatIntegerWithCommas(bytes)} B`;
}

/**
 * Formats a signed byte and percentage delta relative to raw WGSL output.
 */
export function formatDelta(target: OutputByteTarget): string {
	if (target.deltaBytes === 0) {
		return '0 B (baseline)';
	}
	const sign = target.deltaBytes > 0 ? '+' : '-';
	const absBytes = formatIntegerWithCommas(Math.abs(target.deltaBytes));
	const pctSign = target.deltaPercent > 0 ? '+' : '-';
	const absPct = Math.abs(target.deltaPercent).toFixed(1);
	return `${sign}${absBytes} B (${pctSign}${absPct}%)`;
}
