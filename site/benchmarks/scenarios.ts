import { splitLines } from '../../src/source-origin';
import {
	DEFAULT_LARGE_SEED,
	generateLargeFixtureGraph,
} from './fixtures/large-generator';

export type BenchmarkFixtureId = 'small' | 'medium' | 'large';

export interface BenchmarkScenario {
	id: BenchmarkFixtureId;
	name: string;
	description: string;
	fixtures: Record<string, string>;
	entry: string;
	hasIncludes: boolean;
	seed?: number;
}

export interface BenchmarkFixtureSummary {
	id: BenchmarkFixtureId;
	name: string;
	description: string;
	fileCount: number;
	inputBytes: number;
	lineCount: number;
	includeCount: number;
	hasIncludes: boolean;
	seed?: number;
}

const INCLUDE_DIRECTIVE_PATTERN = /^\s*#include\s+"[^"]+"/;

/**
 * Pure UTF-8 byte counter matching `Buffer.byteLength(text, 'utf8')` without
 * relying on Node `Buffer` or `TextEncoder`.
 */
export function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code <= 0x7f) {
			bytes += 1;
		} else if (code <= 0x7ff) {
			bytes += 2;
		} else if (code >= 0xd800 && code <= 0xdbff) {
			if (i + 1 < text.length) {
				const next = text.charCodeAt(i + 1);
				if (next >= 0xdc00 && next <= 0xdfff) {
					bytes += 4;
					i += 1;
					continue;
				}
			}
			// Lone high surrogate encodes as U+FFFD (3 bytes in UTF-8)
			bytes += 3;
		} else {
			bytes += 3;
		}
	}
	return bytes;
}

/**
 * Normalizes Vite `import.meta.glob` or filesystem fixture keys to canonical
 * paths relative to `site/benchmarks/fixtures/` (e.g. `small/main.wgsl`).
 */
export function normalizeBenchmarkFixtureGlobMap(
	rawMap: Readonly<Record<string, string>>,
): Record<string, string> {
	const normalized: Record<string, string> = {};
	const keys = Object.keys(rawMap);

	for (let i = 0; i < keys.length; i++) {
		const rawKey = keys[i];
		let key = rawKey.replace(/\\/g, '/');
		key = key.replace(/^(?:\.\/|\/)+/, '');
		key = key.replace(/^(?:site\/)?benchmarks\/fixtures\//, '');
		key = key.replace(/^(?:\.\/|\/)+/, '');
		normalized[key] = rawMap[rawKey];
	}

	return normalized;
}

/**
 * Assembles the canonical `[small, medium, large]` benchmark scenarios with
 * fresh fixture objects per call.
 */
export function createBenchmarkScenarios(
	normalizedFixtures: Readonly<Record<string, string>>,
	largeSeed?: number,
): readonly BenchmarkScenario[] {
	const smallMain = normalizedFixtures['small/main.wgsl'];
	if (typeof smallMain !== 'string') {
		throw new Error('Missing required benchmark fixture: small/main.wgsl');
	}

	const mediumMain = normalizedFixtures['medium/main.wgsl'];
	if (typeof mediumMain !== 'string') {
		throw new Error('Missing required benchmark fixture: medium/main.wgsl');
	}

	const mediumFixtures: Record<string, string> = {};
	const keys = Object.keys(normalizedFixtures);
	let mediumSubfileCount = 0;
	for (let i = 0; i < keys.length; i++) {
		const key = keys[i];
		if (key.indexOf('medium/') === 0) {
			const relPath = key.slice('medium/'.length);
			if (relPath.length > 0) {
				mediumFixtures[relPath] = normalizedFixtures[key];
				if (relPath !== 'main.wgsl') {
					mediumSubfileCount += 1;
				}
			}
		}
	}

	if (mediumSubfileCount === 0) {
		throw new Error(
			'Missing required benchmark fixture subfiles under medium/',
		);
	}

	const largePreamble = normalizedFixtures['large/preamble.wgsl'];
	if (typeof largePreamble !== 'string') {
		throw new Error('Missing required benchmark fixture: large/preamble.wgsl');
	}

	const resolvedSeed =
		largeSeed !== undefined ? largeSeed : DEFAULT_LARGE_SEED;
	const largeGraph = generateLargeFixtureGraph({
		seed: resolvedSeed,
		preamble: largePreamble,
	});

	const smallScenario: BenchmarkScenario = {
		id: 'small',
		name: 'Small',
		description:
			'Single-file WGSL+ shader (~100 lines) with macros, conditionals, and zero #include directives.',
		fixtures: {
			'main.wgsl': smallMain,
		},
		entry: 'main.wgsl',
		hasIncludes: false,
	};

	const mediumScenario: BenchmarkScenario = {
		id: 'medium',
		name: 'Medium',
		description:
			'12-file shallow #include tree with diamond header reuse and mixed #define/#ifdef/#if branches.',
		fixtures: mediumFixtures,
		entry: 'main.wgsl',
		hasIncludes: true,
	};

	const largeScenario: BenchmarkScenario = {
		id: 'large',
		name: 'Large',
		description:
			'64-file deterministic seeded DAG with diamond includes, nested conditionals, and macro-heavy headers.',
		fixtures: largeGraph.files,
		entry: largeGraph.entry,
		hasIncludes: true,
		seed: largeGraph.seed,
	};

	return [smallScenario, mediumScenario, largeScenario];
}

/**
 * Computes file count, total UTF-8 input bytes, total line count, and #include
 * directive count across all files in a benchmark scenario.
 */
export function summarizeScenario(
	scenario: BenchmarkScenario,
): BenchmarkFixtureSummary {
	const keys = Object.keys(scenario.fixtures).sort();
	let inputBytes = 0;
	let lineCount = 0;
	let includeCount = 0;

	for (let i = 0; i < keys.length; i++) {
		const content = scenario.fixtures[keys[i]];
		inputBytes += utf8ByteLength(content);
		const lines = splitLines(content);
		lineCount += lines.length;
		for (let j = 0; j < lines.length; j++) {
			if (INCLUDE_DIRECTIVE_PATTERN.test(lines[j])) {
				includeCount += 1;
			}
		}
	}

	const summary: BenchmarkFixtureSummary = {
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
