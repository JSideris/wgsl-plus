import preprocessWgsl from 'wgsl-plus-preprocess';
import { mountChrome } from './components/chrome';
import {
	createShowcaseRegistry,
	normalizeFixtureGlobMap,
} from './examples/registry';
import {
	buildShowCodeSnippet,
	getDefaultControlValues,
	renderShowcaseSidebar,
	resolveShowcaseRoute,
	runShowcaseExample,
} from './examples/runner';
import type {
	ShowcaseControl,
	ShowcaseControlValues,
	ShowcaseDiagnostic,
	ShowcaseExample,
	ShowcaseMode,
	ShowcaseRegistry,
	ShowcaseRunResult,
	TransformSizeEntry,
} from './examples/types';
import { escapeHtml, highlightCode } from './utils/highlight';
import { renderMarkdown } from './utils/markdown';

const rawFixtureModules = import.meta.glob<string>(
	'./examples/fixtures/**/*.wgsl',
	{ query: '?raw', eager: true, import: 'default' },
);

const SHOWCASE_TITLE_SUFFIX = 'Examples — WGSL+';
const COPY_FEEDBACK_MS = 1800;

const MODE_LABELS: Record<ShowcaseMode, string> = {
	preprocess: 'Mode: preprocess',
	link: 'Mode: link',
	'compile-memory': 'Mode: compile-memory',
};

function formatWallTime(wallTimeMs: number): string {
	if (wallTimeMs < 0.01) {
		return '< 0.01 ms';
	}
	return `${wallTimeMs.toFixed(2)} ms`;
}

function formatLineCount(lineCount: number): string {
	return `${lineCount} ${lineCount === 1 ? 'line' : 'lines'}`;
}

function formatTransformDelta(entry: TransformSizeEntry): string {
	if (entry.transform === 'none') {
		return '0 B (baseline)';
	}
	const byteSign = entry.deltaBytes > 0 ? '+' : '';
	const pctSign = entry.deltaPercent > 0 ? '+' : '';
	return `${byteSign}${entry.deltaBytes} B (${pctSign}${entry.deltaPercent}%)`;
}

function buildCategoryTitleMap(
	registry: ShowcaseRegistry,
): Record<string, string> {
	const map: Record<string, string> = {};
	for (let i = 0; i < registry.categories.length; i += 1) {
		const category = registry.categories[i];
		map[category.id] = category.title;
	}
	return map;
}

function syncActiveSidebarLink(
	sidebarEl: HTMLElement,
	activeKey: string | null,
): void {
	const links = sidebarEl.querySelectorAll<HTMLAnchorElement>(
		'.showcase-sidebar-link',
	);
	const targetHref = activeKey !== null ? `#${activeKey}` : null;
	for (let i = 0; i < links.length; i += 1) {
		const link = links[i];
		const isActive =
			targetHref !== null && link.getAttribute('href') === targetHref;
		link.classList.toggle('is-active', isActive);
		if (isActive) {
			link.setAttribute('aria-current', 'page');
		} else {
			link.removeAttribute('aria-current');
		}
	}
}

function renderDiagnosticMetaHtml(diagnostic: ShowcaseDiagnostic): string {
	const chips: string[] = [
		`<span class="showcase-diagnostic-chip"><strong>Error</strong> ${escapeHtml(diagnostic.name)}</span>`,
	];
	if (diagnostic.file !== undefined) {
		chips.push(
			`<span class="showcase-diagnostic-chip"><strong>File</strong> <code>${escapeHtml(diagnostic.file)}</code></span>`,
		);
	}
	if (diagnostic.line !== undefined) {
		chips.push(
			`<span class="showcase-diagnostic-chip"><strong>Line</strong> <code>${escapeHtml(String(diagnostic.line))}</code></span>`,
		);
	}
	if (diagnostic.column !== undefined) {
		chips.push(
			`<span class="showcase-diagnostic-chip"><strong>Column</strong> <code>${escapeHtml(String(diagnostic.column))}</code></span>`,
		);
	}
	return chips.join('');
}

function renderTransformComparisonHtml(
	entries: readonly TransformSizeEntry[],
	activeTransform: ShowcaseRunResult['plan']['transform'],
): string {
	const rows: string[] = [];
	for (let i = 0; i < entries.length; i += 1) {
		const entry = entries[i];
		const isActive = entry.transform === activeTransform;
		const rowClass = isActive ? ' class="is-active-transform"' : '';
		const mainBadgeClass = entry.preservesMainEntrypoint
			? 'showcase-transform-badge is-preserved'
			: 'showcase-transform-badge is-changed';
		const mainBadgeText = entry.preservesMainEntrypoint
			? 'Preserved'
			: 'Changed';
		const activeTag = isActive
			? ' <span class="showcase-transform-active-tag">active</span>'
			: '';

		rows.push(
			[
				`<tr${rowClass}>`,
				`<td><code>${escapeHtml(entry.label)}</code>${activeTag}</td>`,
				`<td>${escapeHtml(String(entry.bytes))} B</td>`,
				`<td>${escapeHtml(formatTransformDelta(entry))}</td>`,
				`<td><span class="${mainBadgeClass}">${mainBadgeText}</span></td>`,
				'</tr>',
			].join(''),
		);
	}

	return [
		'<div class="showcase-transform-header">',
		'  <h2 class="showcase-transform-title">Transform Size Comparison</h2>',
		'  <span class="showcase-transform-subtitle">Measured over the active linked + preprocessed WGSL</span>',
		'</div>',
		'<div class="showcase-transform-table-wrap">',
		'  <table class="showcase-transform-table">',
		'    <thead>',
		'      <tr>',
		'        <th scope="col">Transform</th>',
		'        <th scope="col">UTF-8 Size</th>',
		'        <th scope="col">Delta vs None</th>',
		'        <th scope="col"><code>fn main</code></th>',
		'      </tr>',
		'    </thead>',
		`    <tbody>${rows.join('')}</tbody>`,
		'  </table>',
		'</div>',
	].join('\n');
}

async function copyTextToClipboard(text: string): Promise<boolean> {
	if (
		typeof navigator !== 'undefined' &&
		navigator.clipboard &&
		typeof navigator.clipboard.writeText === 'function'
	) {
		try {
			await navigator.clipboard.writeText(text);
			return true;
		} catch {
			// Fall through to legacy textarea fallback
		}
	}

	const textarea = document.createElement('textarea');
	textarea.value = text;
	textarea.setAttribute('aria-hidden', 'true');
	textarea.readOnly = true;
	textarea.style.position = 'fixed';
	textarea.style.opacity = '0';
	textarea.style.pointerEvents = 'none';
	document.body.appendChild(textarea);

	try {
		textarea.select();
		return document.execCommand('copy');
	} catch {
		return false;
	} finally {
		document.body.removeChild(textarea);
	}
}

function initShowcase(): void {
	mountChrome('examples', document);

	const sidebarEl = document.getElementById('showcase-sidebar');
	const sidebarToggleBtn = document.getElementById(
		'showcase-sidebar-toggle',
	) as HTMLButtonElement | null;
	const mainEl = document.getElementById('showcase-main');
	const notFoundEl = document.getElementById('showcase-not-found');
	const headerPanelEl = document.getElementById('showcase-header-panel');
	const categoryBadgeEl = document.getElementById('showcase-category-badge');
	const modeBadgeEl = document.getElementById('showcase-mode-badge');
	const titleEl = document.getElementById('showcase-title');
	const descriptionEl = document.getElementById('showcase-description');
	const controlsBarEl = document.getElementById('showcase-controls');
	const dynamicControlsEl = document.getElementById(
		'showcase-dynamic-controls',
	);
	const resetBtn = document.getElementById(
		'showcase-reset',
	) as HTMLButtonElement | null;
	const toggleCodeBtn = document.getElementById(
		'showcase-toggle-code',
	) as HTMLButtonElement | null;
	const metricsEl = document.getElementById('showcase-metrics');
	const wallTimeEl = document.getElementById('metric-wall-time');
	const inputBytesEl = document.getElementById('metric-input-bytes');
	const outputBytesEl = document.getElementById('metric-output-bytes');
	const lineCountEl = document.getElementById('metric-line-count');
	const transformComparisonEl = document.getElementById(
		'showcase-transform-comparison',
	);
	const panesEl = document.getElementById('showcase-panes');
	const fileTabsEl = document.getElementById('showcase-file-tabs');
	const inputPanelEl = document.getElementById('showcase-input-panel');
	const inputCodeEl = document.getElementById('showcase-input-code');
	const outputPaneEl = document.getElementById('showcase-output-pane');
	const pipelineLabelEl = document.getElementById('showcase-pipeline-label');
	const outputStatusEl = document.getElementById('showcase-output-status');
	const diagnosticMetaEl = document.getElementById('showcase-diagnostic-meta');
	const outputPanelEl = document.getElementById('showcase-output-panel');
	const outputCodeEl = document.getElementById('showcase-output-code');
	const codePanelEl = document.getElementById('showcase-code-panel');
	const copyCodeBtn = document.getElementById(
		'showcase-copy-code',
	) as HTMLButtonElement | null;
	const copyStatusEl = document.getElementById('showcase-copy-status');
	const codeContentEl = document.getElementById('showcase-code-content');

	if (
		!sidebarEl ||
		!mainEl ||
		!titleEl ||
		!descriptionEl ||
		!fileTabsEl ||
		!inputPanelEl ||
		!inputCodeEl ||
		!outputPaneEl ||
		!outputPanelEl ||
		!outputCodeEl
	) {
		return;
	}

	const registry = createShowcaseRegistry(
		normalizeFixtureGlobMap(rawFixtureModules),
	);
	const categoryTitleById = buildCategoryTitleMap(registry);

	sidebarEl.innerHTML = renderShowcaseSidebar(registry);

	const setSidebarOpen = (open: boolean): void => {
		sidebarEl.classList.toggle('is-open', open);
		if (sidebarToggleBtn) {
			sidebarToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
		}
	};

	if (sidebarToggleBtn) {
		sidebarToggleBtn.addEventListener('click', () => {
			const isExpanded =
				sidebarToggleBtn.getAttribute('aria-expanded') === 'true';
			setSidebarOpen(!isExpanded);
		});
	}

	sidebarEl.addEventListener('click', (event) => {
		const target = event.target as HTMLElement | null;
		if (target && target.closest('a')) {
			setSidebarOpen(false);
		}
	});

	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && sidebarEl.classList.contains('is-open')) {
			setSidebarOpen(false);
			sidebarToggleBtn?.focus();
		}
	});

	outputPanelEl.addEventListener('animationend', () => {
		outputPanelEl.classList.remove('is-updating');
	});

	let activeExample: ShowcaseExample | null = null;
	let controlValues: ShowcaseControlValues = {};
	let activeFile = '';
	let lastRunResult: ShowcaseRunResult | null = null;
	let lastShowCodeSnippet = '';
	let copyResetTimer: number | undefined;

	const setCodePanelOpen = (open: boolean): void => {
		if (codePanelEl) {
			codePanelEl.hidden = !open;
		}
		if (toggleCodeBtn) {
			toggleCodeBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
			toggleCodeBtn.textContent = open ? 'Hide code' : 'Show code';
		}
	};

	const setExampleSectionsVisible = (visible: boolean): void => {
		if (headerPanelEl) {
			headerPanelEl.hidden = !visible;
		}
		if (controlsBarEl) {
			controlsBarEl.hidden = !visible;
		}
		if (metricsEl) {
			metricsEl.hidden = !visible;
		}
		if (panesEl) {
			panesEl.hidden = !visible;
		}
		if (!visible) {
			if (transformComparisonEl) {
				transformComparisonEl.hidden = true;
				transformComparisonEl.innerHTML = '';
			}
			setCodePanelOpen(false);
		}
	};

	const renderActiveInputFile = (
		fixtures: Readonly<Record<string, string>>,
	): void => {
		const fixtureKeys = Object.keys(fixtures);
		if (fixtureKeys.length === 0) {
			activeFile = '';
			fileTabsEl.innerHTML = '';
			inputPanelEl.removeAttribute('aria-labelledby');
			inputCodeEl.innerHTML = '';
			return;
		}

		if (!activeFile || !Object.prototype.hasOwnProperty.call(fixtures, activeFile)) {
			activeFile = fixtureKeys[0];
		}

		fileTabsEl.innerHTML = '';
		const tabButtons: HTMLButtonElement[] = [];

		for (let i = 0; i < fixtureKeys.length; i += 1) {
			const filePath = fixtureKeys[i];
			const isSelected = filePath === activeFile;
			const tabBtn = document.createElement('button');
			tabBtn.type = 'button';
			tabBtn.id = `showcase-file-tab-${i}`;
			tabBtn.className = isSelected
				? 'showcase-file-tab is-active'
				: 'showcase-file-tab';
			tabBtn.setAttribute('role', 'tab');
			tabBtn.dataset.file = filePath;
			tabBtn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
			tabBtn.setAttribute('aria-controls', 'showcase-input-panel');
			tabBtn.setAttribute('tabindex', isSelected ? '0' : '-1');
			tabBtn.textContent = filePath;
			fileTabsEl.appendChild(tabBtn);
			tabButtons.push(tabBtn);

			if (isSelected) {
				inputPanelEl.setAttribute('aria-labelledby', tabBtn.id);
			}
		}

		const activateTab = (nextTab: HTMLButtonElement, moveFocus: boolean): void => {
			const nextFile = nextTab.dataset.file;
			if (!nextFile || !lastRunResult) {
				return;
			}
			activeFile = nextFile;
			for (let j = 0; j < tabButtons.length; j += 1) {
				const btn = tabButtons[j];
				const selected = btn.dataset.file === activeFile;
				btn.classList.toggle('is-active', selected);
				btn.setAttribute('aria-selected', selected ? 'true' : 'false');
				btn.setAttribute('tabindex', selected ? '0' : '-1');
				if (selected) {
					inputPanelEl.setAttribute('aria-labelledby', btn.id);
				}
			}
			if (moveFocus) {
				nextTab.focus();
			}
			const source = lastRunResult.plan.fixtures[activeFile] ?? '';
			inputCodeEl.innerHTML = highlightCode(source, 'wgsl');
		};

		for (let i = 0; i < tabButtons.length; i += 1) {
			const tabBtn = tabButtons[i];
			tabBtn.addEventListener('click', () => {
				activateTab(tabBtn, false);
			});
			tabBtn.addEventListener('keydown', (event: KeyboardEvent) => {
				let nextIndex = -1;
				if (event.key === 'ArrowRight') {
					nextIndex = (i + 1) % tabButtons.length;
				} else if (event.key === 'ArrowLeft') {
					nextIndex = (i - 1 + tabButtons.length) % tabButtons.length;
				} else if (event.key === 'Home') {
					nextIndex = 0;
				} else if (event.key === 'End') {
					nextIndex = tabButtons.length - 1;
				}

				if (nextIndex !== -1) {
					event.preventDefault();
					activateTab(tabButtons[nextIndex], true);
				}
			});
		}

		const activeSource = fixtures[activeFile] ?? '';
		inputCodeEl.innerHTML = highlightCode(activeSource, 'wgsl');
	};

	const executeAndRender = (animateOutput: boolean): void => {
		if (!activeExample) {
			return;
		}

		const result = runShowcaseExample(
			activeExample,
			controlValues,
			preprocessWgsl,
		);
		lastRunResult = result;

		if (modeBadgeEl) {
			modeBadgeEl.textContent = MODE_LABELS[result.plan.mode];
		}

		renderActiveInputFile(result.plan.fixtures);

		if (pipelineLabelEl) {
			pipelineLabelEl.textContent = result.pipelineLabel;
		}

		if (result.ok) {
			outputPaneEl.classList.remove('is-error');
			outputPanelEl.classList.remove('is-error');
			if (outputStatusEl) {
				outputStatusEl.classList.remove('is-error');
				outputStatusEl.classList.add('is-ok');
				outputStatusEl.textContent = `OK · ${result.outputLanguage.toUpperCase()}`;
			}
			if (diagnosticMetaEl) {
				diagnosticMetaEl.hidden = true;
				diagnosticMetaEl.innerHTML = '';
			}
			outputCodeEl.className = `language-${result.outputLanguage}`;
			outputCodeEl.innerHTML = highlightCode(
				result.output,
				result.outputLanguage,
			);
		} else {
			const diagnostic = result.diagnostic ?? {
				name: 'Error',
				message: 'Unknown error',
				isWgslPlusError: false,
			};
			outputPaneEl.classList.add('is-error');
			outputPanelEl.classList.add('is-error');
			if (outputStatusEl) {
				outputStatusEl.classList.remove('is-ok');
				outputStatusEl.classList.add('is-error');
				outputStatusEl.textContent = diagnostic.isWgslPlusError
					? 'WgslPlusError'
					: diagnostic.name;
			}
			if (diagnosticMetaEl) {
				diagnosticMetaEl.hidden = false;
				diagnosticMetaEl.innerHTML = renderDiagnosticMetaHtml(diagnostic);
			}
			outputCodeEl.className = 'language-plaintext';
			outputCodeEl.innerHTML = escapeHtml(diagnostic.message);
		}

		if (animateOutput) {
			outputPanelEl.classList.remove('is-updating');
			void outputPanelEl.offsetWidth;
			outputPanelEl.classList.add('is-updating');
		}

		if (wallTimeEl) {
			wallTimeEl.textContent = formatWallTime(result.metrics.wallTimeMs);
		}
		if (inputBytesEl) {
			inputBytesEl.textContent = `${result.metrics.inputBytes} B`;
		}
		if (outputBytesEl) {
			outputBytesEl.textContent = `${result.metrics.outputBytes} B`;
		}
		if (lineCountEl) {
			lineCountEl.textContent = formatLineCount(result.metrics.lineCount);
		}

		if (transformComparisonEl) {
			if (
				result.transformComparison &&
				result.transformComparison.length > 0
			) {
				transformComparisonEl.hidden = false;
				transformComparisonEl.innerHTML = renderTransformComparisonHtml(
					result.transformComparison,
					result.plan.transform,
				);
			} else {
				transformComparisonEl.hidden = true;
				transformComparisonEl.innerHTML = '';
			}
		}

		lastShowCodeSnippet = buildShowCodeSnippet(activeExample, result.plan);
		if (codeContentEl) {
			codeContentEl.innerHTML = highlightCode(lastShowCodeSnippet, 'ts');
		}
	};

	const renderDynamicControls = (example: ShowcaseExample): void => {
		if (!dynamicControlsEl) {
			return;
		}
		dynamicControlsEl.innerHTML = '';
		const controls: readonly ShowcaseControl[] = example.controls ?? [];

		if (controls.length === 0) {
			const hintEl = document.createElement('span');
			hintEl.className = 'showcase-controls-hint';
			hintEl.textContent =
				'Fixed fixture example — inspect virtual tabs or view Node.js code.';
			dynamicControlsEl.appendChild(hintEl);
			return;
		}

		for (let i = 0; i < controls.length; i += 1) {
			const control = controls[i];
			if (control.type === 'toggle') {
				const isPressed = controlValues[control.id] === true;
				const toggleBtn = document.createElement('button');
				toggleBtn.type = 'button';
				toggleBtn.className = 'showcase-toggle-btn';
				toggleBtn.dataset.controlId = control.id;
				toggleBtn.setAttribute('aria-pressed', isPressed ? 'true' : 'false');
				if (control.description) {
					toggleBtn.title = control.description;
				}

				const labelSpan = document.createElement('span');
				labelSpan.className = 'showcase-toggle-label';
				labelSpan.textContent = control.label;

				const stateSpan = document.createElement('span');
				stateSpan.className = 'showcase-toggle-state';
				stateSpan.textContent = isPressed ? 'ON' : 'OFF';

				toggleBtn.appendChild(labelSpan);
				toggleBtn.appendChild(stateSpan);

				toggleBtn.addEventListener('click', () => {
					const nextValue = controlValues[control.id] !== true;
					controlValues[control.id] = nextValue;
					toggleBtn.setAttribute('aria-pressed', nextValue ? 'true' : 'false');
					stateSpan.textContent = nextValue ? 'ON' : 'OFF';
					executeAndRender(true);
				});

				dynamicControlsEl.appendChild(toggleBtn);
			} else {
				const selectGroup = document.createElement('div');
				selectGroup.className = 'showcase-select-group';

				const selectId = `showcase-ctrl-${control.id}`;
				const labelEl = document.createElement('label');
				labelEl.className = 'showcase-select-label';
				labelEl.htmlFor = selectId;
				labelEl.textContent = control.label;

				const selectEl = document.createElement('select');
				selectEl.id = selectId;
				selectEl.className = 'control-select';
				selectEl.dataset.controlId = control.id;
				if (control.description) {
					selectEl.title = control.description;
				}

				for (let j = 0; j < control.options.length; j += 1) {
					const opt = control.options[j];
					const optionEl = document.createElement('option');
					optionEl.value = opt.value;
					optionEl.textContent = opt.label;
					selectEl.appendChild(optionEl);
				}

				const currentVal = controlValues[control.id];
				selectEl.value =
					typeof currentVal === 'string' ? currentVal : control.defaultValue;

				selectEl.addEventListener('change', () => {
					controlValues[control.id] = selectEl.value;
					executeAndRender(true);
				});

				selectGroup.appendChild(labelEl);
				selectGroup.appendChild(selectEl);
				dynamicControlsEl.appendChild(selectGroup);
			}
		}
	};

	const renderNotFound = (unknownKey: string): void => {
		const fallbackExample = registry.examples[0];
		const fallbackKey = fallbackExample?.key ?? 'diamond-include-once';
		const fallbackName = fallbackExample?.name ?? 'Diamond include-once';
		const escapedKey = escapeHtml(unknownKey || window.location.hash);

		setExampleSectionsVisible(false);
		if (notFoundEl) {
			notFoundEl.hidden = false;
			notFoundEl.innerHTML = [
				'<h1 id="showcase-not-found-title">Example not found</h1>',
				`<p>No playground example matches <code>${escapedKey}</code>.</p>`,
				`<p><a class="btn btn-primary" href="#${escapeHtml(fallbackKey)}">Back to ${escapeHtml(fallbackName)}</a></p>`,
			].join('\n');
		}

		mainEl.setAttribute('aria-labelledby', 'showcase-not-found-title');
		syncActiveSidebarLink(sidebarEl, null);
		activeExample = null;
		lastRunResult = null;
		lastShowCodeSnippet = '';
		document.title = `Example Not Found — ${SHOWCASE_TITLE_SUFFIX}`;
	};

	const renderExample = (example: ShowcaseExample): void => {
		if (notFoundEl) {
			notFoundEl.hidden = true;
			notFoundEl.innerHTML = '';
		}
		setExampleSectionsVisible(true);
		setCodePanelOpen(false);
		mainEl.setAttribute('aria-labelledby', 'showcase-title');
		syncActiveSidebarLink(sidebarEl, example.key);

		activeExample = example;
		controlValues = getDefaultControlValues(example);
		activeFile = '';

		document.title = `${example.name} — ${SHOWCASE_TITLE_SUFFIX}`;
		titleEl.textContent = example.name;
		if (categoryBadgeEl) {
			categoryBadgeEl.textContent =
				categoryTitleById[example.category] ?? example.category;
		}
		if (modeBadgeEl) {
			modeBadgeEl.textContent = MODE_LABELS[example.mode];
		}
		descriptionEl.innerHTML = renderMarkdown(example.description);

		renderDynamicControls(example);
		executeAndRender(false);
	};

	if (resetBtn) {
		resetBtn.addEventListener('click', () => {
			if (!activeExample) {
				return;
			}
			controlValues = getDefaultControlValues(activeExample);
			activeFile = '';
			renderDynamicControls(activeExample);
			executeAndRender(true);
		});
	}

	if (toggleCodeBtn && codePanelEl) {
		toggleCodeBtn.addEventListener('click', () => {
			setCodePanelOpen(codePanelEl.hidden);
		});
	}

	if (copyCodeBtn) {
		copyCodeBtn.addEventListener('click', () => {
			if (!lastShowCodeSnippet) {
				return;
			}
			const announce = (message: string): void => {
				if (!copyStatusEl) {
					return;
				}
				copyStatusEl.textContent = '';
				copyStatusEl.textContent = message;
			};

			void copyTextToClipboard(lastShowCodeSnippet).then((copied) => {
				if (copied) {
					if (copyResetTimer !== undefined) {
						window.clearTimeout(copyResetTimer);
					}
					copyCodeBtn.textContent = 'Copied';
					copyCodeBtn.classList.add('is-copied');
					announce('Code snippet copied to clipboard.');
					copyResetTimer = window.setTimeout(() => {
						copyCodeBtn.textContent = 'Copy';
						copyCodeBtn.classList.remove('is-copied');
						copyResetTimer = undefined;
					}, COPY_FEEDBACK_MS);
				} else {
					announce('Copy failed. Select the code snippet manually.');
				}
			});
		});
	}

	const renderCurrentRoute = (): void => {
		if (window.location.hash === '#main-content' && activeExample !== null) {
			return;
		}

		const route = resolveShowcaseRoute(window.location.hash, registry);
		if (route.kind === 'example') {
			renderExample(route.example);
			return;
		}

		renderNotFound(route.rawKey || window.location.hash);
	};

	window.addEventListener('hashchange', renderCurrentRoute);
	renderCurrentRoute();
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initShowcase, { once: true });
} else {
	initShowcase();
}
