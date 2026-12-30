import preprocessWgsl from 'wgsl-plus-preprocess';
import { mountChrome } from './components/chrome';
import {
	DEFAULT_HOME_DEMO_STATE,
	runHomeDemo,
	type HomeDemoFile,
	type HomeDemoState,
} from './home-demo';
import { escapeHtml, highlightCode } from './utils/highlight';
import { type BrowserOutputFormat } from './utils/wrap-output';

const OUTPUT_PIPELINE_LABELS: Record<BrowserOutputFormat, string> = {
	wgsl: 'Linked → Preprocessed → WGSL',
	js: 'Linked → Preprocessed → JS (ESM)',
	ts: 'Linked → Preprocessed → TS',
};

const OUTPUT_LANGUAGE_CLASSES: Record<BrowserOutputFormat, string> = {
	wgsl: 'language-wgsl',
	js: 'language-js',
	ts: 'language-ts',
};

const COPY_FEEDBACK_MS = 1800;

function isHomeDemoFile(value: string | undefined): value is HomeDemoFile {
	return (
		value === 'main.wgsl' ||
		value === 'common/lighting.wgsl' ||
		value === 'common/shadows.wgsl'
	);
}

function isBrowserOutputFormat(
	value: string | undefined,
): value is BrowserOutputFormat {
	return value === 'wgsl' || value === 'js' || value === 'ts';
}

function bindTablist(
	tablistEl: HTMLElement | null,
	tabs: readonly HTMLButtonElement[],
	onActivate: (tab: HTMLButtonElement) => void,
): void {
	if (!tablistEl || tabs.length === 0) {
		return;
	}

	for (let i = 0; i < tabs.length; i += 1) {
		const tab = tabs[i];
		tab.addEventListener('click', () => {
			onActivate(tab);
		});

		tab.addEventListener('keydown', (event: KeyboardEvent) => {
			let nextIndex = -1;
			if (event.key === 'ArrowRight') {
				nextIndex = (i + 1) % tabs.length;
			} else if (event.key === 'ArrowLeft') {
				nextIndex = (i - 1 + tabs.length) % tabs.length;
			} else if (event.key === 'Home') {
				nextIndex = 0;
			} else if (event.key === 'End') {
				nextIndex = tabs.length - 1;
			}

			if (nextIndex !== -1) {
				event.preventDefault();
				const nextTab = tabs[nextIndex];
				nextTab.focus();
				onActivate(nextTab);
			}
		});
	}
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

function initQuickStartHighlighting(): WeakMap<HTMLElement, string> {
	const rawSnippets = new WeakMap<HTMLElement, string>();
	const quickStartEl = document.getElementById('quick-start');
	if (!quickStartEl) {
		return rawSnippets;
	}

	const codeEls = quickStartEl.querySelectorAll<HTMLElement>(
		'code[data-highlight-lang]',
	);
	for (let i = 0; i < codeEls.length; i += 1) {
		const codeEl = codeEls[i];
		const rawText = codeEl.textContent ?? '';
		rawSnippets.set(codeEl, rawText);
		const lang = codeEl.dataset.highlightLang;
		codeEl.innerHTML = highlightCode(rawText, lang);
	}

	return rawSnippets;
}

function initCopyButtons(rawSnippets: WeakMap<HTMLElement, string>): void {
	const statusEl = document.getElementById('hero-copy-status');
	const resetTimers = new WeakMap<HTMLButtonElement, number>();
	const originalLabels = new WeakMap<HTMLButtonElement, string>();

	const announce = (message: string): void => {
		if (!statusEl) {
			return;
		}
		statusEl.textContent = '';
		statusEl.textContent = message;
	};

	const setCopiedFeedback = (btn: HTMLButtonElement): void => {
		const labelEl =
			btn.querySelector<HTMLElement>('[data-copy-label]') ?? btn;
		if (!originalLabels.has(btn)) {
			originalLabels.set(btn, (labelEl.textContent ?? 'Copy').trim());
		}

		const existingTimer = resetTimers.get(btn);
		if (existingTimer !== undefined) {
			window.clearTimeout(existingTimer);
		}

		labelEl.textContent = 'Copied';
		btn.classList.add('is-copied');

		const timerId = window.setTimeout(() => {
			labelEl.textContent = originalLabels.get(btn) ?? 'Copy';
			btn.classList.remove('is-copied');
			resetTimers.delete(btn);
		}, COPY_FEEDBACK_MS);

		resetTimers.set(btn, timerId);
	};

	const bindCopyButton = (
		btn: HTMLButtonElement,
		getText: () => string,
	): void => {
		btn.addEventListener('click', () => {
			const text = getText();
			if (!text) {
				return;
			}
			void copyTextToClipboard(text).then((copied) => {
				if (copied) {
					setCopiedFeedback(btn);
					announce('Copied to clipboard.');
				} else {
					announce('Copy failed. Select the text manually.');
				}
			});
		});
	};

	const heroCopyBtn = document.getElementById(
		'hero-install-copy',
	) as HTMLButtonElement | null;
	if (heroCopyBtn) {
		bindCopyButton(heroCopyBtn, () => heroCopyBtn.dataset.copyText ?? '');
	}

	const snippetCopyBtns = document.querySelectorAll<HTMLButtonElement>(
		'.copy-btn[data-copy-target]',
	);
	for (let i = 0; i < snippetCopyBtns.length; i += 1) {
		const btn = snippetCopyBtns[i];
		bindCopyButton(btn, () => {
			const targetId = btn.dataset.copyTarget;
			if (!targetId) {
				return '';
			}
			const targetEl = document.getElementById(targetId);
			if (!targetEl) {
				return '';
			}
			return rawSnippets.get(targetEl) ?? targetEl.textContent ?? '';
		});
	}
}

function initHome(): void {
	mountChrome('home', document);

	const rawSnippets = initQuickStartHighlighting();
	initCopyButtons(rawSnippets);

	const flagToggleBtn = document.getElementById(
		'demo-flag-toggle',
	) as HTMLButtonElement | null;
	const flagStateEl = document.getElementById('demo-flag-state');
	const inputPanel = document.getElementById('demo-input-panel');
	const inputCodeEl = document.getElementById('demo-input-code');
	const outputPanel = document.getElementById('demo-output-panel');
	const outputCodeEl = document.getElementById('demo-output-code');
	const outputPipelineEl = document.getElementById('demo-output-pipeline');
	const outputStatusEl = document.getElementById('demo-output-status');

	const fileTablistEl = document.querySelector<HTMLElement>(
		'[data-tablist="source-files"]',
	);
	const formatTablistEl = document.querySelector<HTMLElement>(
		'[data-tablist="output-format"]',
	);
	const fileTabs = Array.from(
		document.querySelectorAll<HTMLButtonElement>('.demo-file-tab'),
	);
	const outputTabs = Array.from(
		document.querySelectorAll<HTMLButtonElement>('.demo-tab'),
	);

	if (!inputCodeEl || !outputCodeEl || !outputPanel) {
		return;
	}

	const state: HomeDemoState = {
		enableShadows: DEFAULT_HOME_DEMO_STATE.enableShadows,
		activeFile: DEFAULT_HOME_DEMO_STATE.activeFile,
		outputFormat: DEFAULT_HOME_DEMO_STATE.outputFormat,
	};

	outputPanel.addEventListener('animationend', () => {
		outputPanel.classList.remove('is-updating');
	});

	const renderDemo = (animateOutput: boolean): void => {
		if (flagToggleBtn) {
			flagToggleBtn.setAttribute(
				'aria-pressed',
				state.enableShadows ? 'true' : 'false',
			);
			flagToggleBtn.classList.toggle('is-enabled', state.enableShadows);
			flagToggleBtn.classList.toggle('is-disabled', !state.enableShadows);
		}
		if (flagStateEl) {
			flagStateEl.textContent = state.enableShadows ? 'ON' : 'OFF';
		}

		for (let i = 0; i < fileTabs.length; i += 1) {
			const tab = fileTabs[i];
			const isActive = tab.dataset.file === state.activeFile;
			tab.classList.toggle('is-active', isActive);
			tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
			tab.setAttribute('tabindex', isActive ? '0' : '-1');
			if (isActive && inputPanel && tab.id) {
				inputPanel.setAttribute('aria-labelledby', tab.id);
			}
		}

		for (let i = 0; i < outputTabs.length; i += 1) {
			const tab = outputTabs[i];
			const isActive = tab.dataset.format === state.outputFormat;
			tab.classList.toggle('is-active', isActive);
			tab.setAttribute('aria-selected', isActive ? 'true' : 'false');
			tab.setAttribute('tabindex', isActive ? '0' : '-1');
			if (isActive && tab.id) {
				outputPanel.setAttribute('aria-labelledby', tab.id);
			}
		}

		try {
			const result = runHomeDemo(state, preprocessWgsl);
			inputCodeEl.innerHTML = highlightCode(result.activeFileSource, 'wgsl');
			outputCodeEl.innerHTML = highlightCode(
				result.wrapped,
				state.outputFormat,
			);
			outputCodeEl.className = OUTPUT_LANGUAGE_CLASSES[state.outputFormat];
			outputPanel.classList.remove('is-error');

			if (outputPipelineEl) {
				outputPipelineEl.textContent =
					OUTPUT_PIPELINE_LABELS[state.outputFormat];
			}

			if (outputStatusEl) {
				outputStatusEl.textContent = state.enableShadows
					? `${result.includedCount} files linked · include-once deduplicated`
					: `${result.includedCount} files linked · inactive #include skipped`;
			}

			if (animateOutput) {
				outputPanel.classList.remove('is-updating');
				void outputPanel.offsetWidth;
				outputPanel.classList.add('is-updating');
			}
		} catch (err: unknown) {
			const message = err instanceof Error ? err.message : String(err);
			outputCodeEl.innerHTML = escapeHtml(message);
			outputPanel.classList.add('is-error');
			if (outputStatusEl) {
				outputStatusEl.textContent = 'Compilation error';
			}
		}
	};

	if (flagToggleBtn) {
		flagToggleBtn.addEventListener('click', () => {
			state.enableShadows = !state.enableShadows;
			renderDemo(true);
		});
	}

	bindTablist(fileTablistEl, fileTabs, (tab) => {
		const nextFile = tab.dataset.file;
		if (!isHomeDemoFile(nextFile) || nextFile === state.activeFile) {
			return;
		}
		state.activeFile = nextFile;
		renderDemo(false);
	});

	bindTablist(formatTablistEl, outputTabs, (tab) => {
		const nextFormat = tab.dataset.format;
		if (!isBrowserOutputFormat(nextFormat) || nextFormat === state.outputFormat) {
			return;
		}
		state.outputFormat = nextFormat;
		renderDemo(true);
	});

	renderDemo(false);
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initHome, { once: true });
} else {
	initHome();
}
