import preprocessWgsl from 'wgsl-plus-preprocess';
import pkg from '../package.json';
import {
	DEFAULT_BENCHMARK_CONFIG,
	formatBytes,
	formatDelta,
	formatMs,
	runBenchmarkSuite,
	type BenchmarkEnvironment,
	type BenchmarkSuiteReport,
	type OutputByteTarget,
} from './benchmarks/runners';
import {
	createBenchmarkScenarios,
	normalizeBenchmarkFixtureGlobMap,
	summarizeScenario,
	type BenchmarkFixtureSummary,
	type BenchmarkScenario,
} from './benchmarks/scenarios';
import { mountChrome } from './components/chrome';
import { escapeHtml } from './utils/highlight';

const rawFixtureModules = import.meta.glob<string>(
	'./benchmarks/fixtures/**/*.wgsl',
	{ query: '?raw', eager: true, import: 'default' },
);

function detectEnvironment(): BenchmarkEnvironment {
	const rawCores =
		typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : NaN;
	const hardwareConcurrency =
		typeof rawCores === 'number' && Number.isFinite(rawCores) && rawCores > 0
			? rawCores
			: null;
	const userAgent =
		typeof navigator !== 'undefined' && navigator.userAgent
			? navigator.userAgent
			: 'Unknown';

	return {
		libraryVersion: pkg.version,
		userAgent,
		hardwareConcurrency,
		runtime: 'browser',
	};
}

function formatHexSeed(seed: number): string {
	return `0x${(seed >>> 0).toString(16).padStart(8, '0')} (${seed >>> 0})`;
}

function renderEnvironmentHtml(env: BenchmarkEnvironment): string {
	const coresLabel =
		env.hardwareConcurrency !== null
			? `${env.hardwareConcurrency} logical ${env.hardwareConcurrency === 1 ? 'core' : 'cores'}`
			: 'Unavailable';

	return [
		`<span class="bench-env-item"><span class="bench-env-label">Library</span><span class="bench-env-value">wgsl-plus v${escapeHtml(env.libraryVersion)}</span></span>`,
		`<span class="bench-env-item"><span class="bench-env-label">CPU</span><span class="bench-env-value">${escapeHtml(coresLabel)}</span></span>`,
		`<span class="bench-env-item"><span class="bench-env-label">User Agent</span><span class="bench-env-value">${escapeHtml(env.userAgent)}</span></span>`,
	].join('');
}

function renderFixtureCardsHtml(
	summaries: readonly BenchmarkFixtureSummary[],
): string {
	const cards: string[] = [];

	for (let i = 0; i < summaries.length; i += 1) {
		const summary = summaries[i];
		const fileLabel = `${summary.fileCount} ${summary.fileCount === 1 ? 'file' : 'files'}`;
		const includeLabel = `${summary.includeCount} ${summary.includeCount === 1 ? '#include' : '#includes'}`;
		const seedItem =
			summary.seed !== undefined
				? `<li class="bench-fixture-meta-seed">seed ${escapeHtml(formatHexSeed(summary.seed))}</li>`
				: '';

		cards.push(
			[
				'<article class="bench-fixture-card">',
				'<div class="bench-fixture-header">',
				`<h3 class="bench-fixture-title">${escapeHtml(summary.name)}</h3>`,
				`<span class="bench-fixture-badge">${escapeHtml(fileLabel)}</span>`,
				'</div>',
				`<p class="bench-fixture-desc">${escapeHtml(summary.description)}</p>`,
				'<ul class="bench-fixture-meta">',
				`<li>${escapeHtml(formatBytes(summary.inputBytes))}</li>`,
				`<li>${escapeHtml(String(summary.lineCount))} lines</li>`,
				`<li>${escapeHtml(includeLabel)}</li>`,
				seedItem,
				'</ul>',
				'</article>',
			].join(''),
		);
	}

	return cards.join('');
}

function renderThroughputRowsHtml(report: BenchmarkSuiteReport): string {
	let maxWarmMedianMs = 0;
	for (let i = 0; i < report.results.length; i += 1) {
		const res = report.results[i];
		if (res.operations.preprocess.stats.warmMedianMs > maxWarmMedianMs) {
			maxWarmMedianMs = res.operations.preprocess.stats.warmMedianMs;
		}
		if (res.operations.linkPreprocess.stats.warmMedianMs > maxWarmMedianMs) {
			maxWarmMedianMs = res.operations.linkPreprocess.stats.warmMedianMs;
		}
	}

	const rows: string[] = [];
	let rowIndex = 0;

	for (let i = 0; i < report.results.length; i += 1) {
		const res = report.results[i];
		const ops = [res.operations.preprocess, res.operations.linkPreprocess];

		for (let j = 0; j < ops.length; j += 1) {
			const op = ops[j];
			const pct =
				maxWarmMedianMs > 0
					? Math.max(
							4,
							Math.min(
								100,
								Math.round((op.stats.warmMedianMs / maxWarmMedianMs) * 1000) /
									10,
							),
						)
					: 4;
			const barModifier =
				op.operation === 'preprocess' ? 'is-preprocess' : 'is-link-preprocess';

			rows.push(
				[
					`<tr class="bench-row is-revealed" style="--row-index: ${rowIndex}">`,
					`<td class="bench-cell-fixture">${escapeHtml(res.fixture.name)}</td>`,
					`<td class="bench-cell-op">${escapeHtml(op.label)}</td>`,
					`<td class="bench-cell-num">${escapeHtml(formatMs(op.stats.coldMs))}</td>`,
					`<td class="bench-cell-num">${escapeHtml(formatMs(op.stats.warmMedianMs))}</td>`,
					`<td class="bench-cell-num">${escapeHtml(formatMs(op.stats.p95Ms))}</td>`,
					`<td class="bench-cell-num">${escapeHtml(formatBytes(op.outputBytes))}</td>`,
					'<td class="bench-cell-bar">',
					`<div class="bench-bar-track" aria-label="${escapeHtml(`${pct.toFixed(1)}% of max warm median`)}">`,
					`<div class="bench-bar-fill ${barModifier} is-revealed" style="width: ${pct}%; --row-index: ${rowIndex}"></div>`,
					'</div>',
					'</td>',
					'</tr>',
				].join(''),
			);
			rowIndex += 1;
		}
	}

	return rows.join('');
}

function renderByteCellHtml(target: OutputByteTarget): string {
	const deltaClass =
		target.deltaBytes < 0
			? 'bench-byte-delta is-smaller'
			: target.deltaBytes > 0
				? 'bench-byte-delta is-larger'
				: 'bench-byte-delta';

	return [
		'<td class="bench-cell-bytes">',
		`<span class="bench-byte-primary">${escapeHtml(formatBytes(target.bytes))}</span>`,
		`<span class="${deltaClass}">${escapeHtml(formatDelta(target))}</span>`,
		'</td>',
	].join('');
}

function renderByteRowsHtml(report: BenchmarkSuiteReport): string {
	const rows: string[] = [];

	for (let i = 0; i < report.results.length; i += 1) {
		const res = report.results[i];
		const b = res.outputBytes;
		rows.push(
			[
				`<tr class="bench-row is-revealed" style="--row-index: ${i}">`,
				`<td class="bench-cell-fixture">${escapeHtml(res.fixture.name)}</td>`,
				renderByteCellHtml(b.wgsl),
				renderByteCellHtml(b.jsEsm),
				renderByteCellHtml(b.ts),
				renderByteCellHtml(b.minified),
				renderByteCellHtml(b.obfuscated),
				'</tr>',
			].join(''),
		);
	}

	return rows.join('');
}

function triggerJsonDownload(report: BenchmarkSuiteReport): void {
	const json = `${JSON.stringify(report, null, 2)}\n`;
	const blob = new Blob([json], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = `wgsl-plus-benchmarks-v${pkg.version}.json`;
	document.body.appendChild(link);
	try {
		link.click();
	} finally {
		document.body.removeChild(link);
		URL.revokeObjectURL(url);
	}
}

function initBenchmarks(): void {
	mountChrome('benchmarks', document);

	const runBtn = document.getElementById(
		'bench-run-btn',
	) as HTMLButtonElement | null;
	const downloadBtn = document.getElementById(
		'bench-download-btn',
	) as HTMLButtonElement | null;
	const statusEl = document.getElementById('bench-status');
	const envEl = document.getElementById('bench-env');
	const fixturesEl = document.getElementById('bench-fixtures');
	const throughputTable = document.getElementById('bench-throughput-table');
	const throughputTbody = document.getElementById('bench-throughput-tbody');
	const bytesTable = document.getElementById('bench-bytes-table');
	const bytesTbody = document.getElementById('bench-bytes-tbody');

	if (
		!runBtn ||
		!downloadBtn ||
		!statusEl ||
		!envEl ||
		!fixturesEl ||
		!throughputTbody ||
		!bytesTbody
	) {
		return;
	}

	const environment = detectEnvironment();
	const normalizedFixtures = normalizeBenchmarkFixtureGlobMap(rawFixtureModules);
	const scenarios: readonly BenchmarkScenario[] =
		createBenchmarkScenarios(normalizedFixtures);
	const summaries = scenarios.map((scenario) => summarizeScenario(scenario));

	envEl.innerHTML = renderEnvironmentHtml(environment);
	fixturesEl.innerHTML = renderFixtureCardsHtml(summaries);

	let isRunning = false;
	let lastReport: BenchmarkSuiteReport | null = null;

	const setStatus = (
		message: string,
		stateClass: 'idle' | 'is-running' | 'is-complete' | 'is-error',
	): void => {
		statusEl.textContent = message;
		statusEl.classList.remove('is-running', 'is-complete', 'is-error');
		if (stateClass !== 'idle') {
			statusEl.classList.add(stateClass);
		}
	};

	const setBusy = (busy: boolean): void => {
		const value = busy ? 'true' : 'false';
		if (throughputTable) {
			throughputTable.setAttribute('aria-busy', value);
		}
		if (bytesTable) {
			bytesTable.setAttribute('aria-busy', value);
		}
	};

	runBtn.addEventListener('click', () => {
		if (isRunning) {
			return;
		}

		isRunning = true;
		runBtn.disabled = true;
		downloadBtn.disabled = true;
		setBusy(true);
		setStatus(
			`Running Small, Medium, and Large benchmarks (cold N=${DEFAULT_BENCHMARK_CONFIG.coldRuns}, warmup ${DEFAULT_BENCHMARK_CONFIG.warmupRuns}, warm M=${DEFAULT_BENCHMARK_CONFIG.warmRuns})…`,
			'is-running',
		);

		window.setTimeout(() => {
			try {
				const report = runBenchmarkSuite(
					scenarios,
					preprocessWgsl,
					environment,
					DEFAULT_BENCHMARK_CONFIG,
				);
				lastReport = report;
				throughputTbody.innerHTML = renderThroughputRowsHtml(report);
				bytesTbody.innerHTML = renderByteRowsHtml(report);
				downloadBtn.disabled = false;
				setStatus(
					`Completed ${report.results.length} fixtures (${report.results.length * 2} operations) — ready to download JSON.`,
					'is-complete',
				);
			} catch (err: unknown) {
				const message = err instanceof Error ? err.message : String(err);
				setStatus(`Benchmark run failed: ${message}`, 'is-error');
				downloadBtn.disabled = lastReport === null;
			} finally {
				isRunning = false;
				runBtn.disabled = false;
				setBusy(false);
			}
		}, 0);
	});

	downloadBtn.addEventListener('click', () => {
		if (lastReport === null) {
			return;
		}
		triggerJsonDownload(lastReport);
	});
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initBenchmarks, { once: true });
} else {
	initBenchmarks();
}
