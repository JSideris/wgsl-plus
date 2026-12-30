import structureMarkdown from '../docs/structure.md?raw';
import { mountChrome } from './components/chrome';
import {
	parseDocsStructure,
	renderDocsPager,
	renderDocsSidebar,
	resolveDocRoute,
	type DocEntry,
	type DocStructure,
} from './utils/docs-structure';
import { escapeHtml } from './utils/highlight';
import { renderMarkdown } from './utils/markdown';

const rawDocModules = import.meta.glob<string>('../docs/*.md', {
	query: '?raw',
	eager: true,
	import: 'default',
});

const DOCS_TITLE_SUFFIX = 'WGSL+ Documentation';

function buildDocsMap(modules: Record<string, string>): Map<string, string> {
	const docsByFile = new Map<string, string>();
	for (const [rawKey, content] of Object.entries(modules)) {
		const normalized = rawKey
			.replace(/\\/g, '/')
			.replace(/^\.\.\/docs\//, '')
			.replace(/^\.\//, '');
		const lower = normalized.toLowerCase();
		if (
			!normalized ||
			normalized.startsWith('/') ||
			normalized.includes('..') ||
			lower === 'structure.md' ||
			lower === 'roadmap/website-spec.md' ||
			lower.endsWith('website-spec.md')
		) {
			continue;
		}
		docsByFile.set(normalized, content);
	}
	return docsByFile;
}

function findHeadingInContent(
	contentEl: HTMLElement,
	anchor: string,
): HTMLElement | null {
	if (!anchor) {
		return null;
	}

	const exact = document.getElementById(anchor);
	if (exact && contentEl.contains(exact)) {
		return exact;
	}

	const lowerAnchor = anchor.toLowerCase();
	const candidates = contentEl.querySelectorAll<HTMLElement>('[id]');
	for (let i = 0; i < candidates.length; i += 1) {
		const candidate = candidates[i];
		if (candidate.id.toLowerCase() === lowerAnchor) {
			return candidate;
		}
	}

	return null;
}

function syncActiveSidebarLink(
	sidebarEl: HTMLElement,
	activeSlug: string | null,
): void {
	const links =
		sidebarEl.querySelectorAll<HTMLAnchorElement>('.docs-sidebar-link');
	const targetHref = activeSlug !== null ? `#${activeSlug}` : null;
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

function initDocumentation(): void {
	mountChrome('docs', document);

	const sidebarEl = document.getElementById('docs-sidebar');
	const contentEl = document.getElementById('docs-content');
	if (!sidebarEl || !contentEl) {
		return;
	}

	const toggleBtn = document.getElementById(
		'docs-sidebar-toggle',
	) as HTMLButtonElement | null;
	const structure: DocStructure = parseDocsStructure(structureMarkdown);
	const docsByFile = buildDocsMap(rawDocModules);

	sidebarEl.innerHTML = renderDocsSidebar(structure);

	const setSidebarOpen = (open: boolean): void => {
		sidebarEl.classList.toggle('is-open', open);
		if (toggleBtn) {
			toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
		}
	};

	if (toggleBtn) {
		toggleBtn.addEventListener('click', () => {
			const isExpanded = toggleBtn.getAttribute('aria-expanded') === 'true';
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
			toggleBtn?.focus();
		}
	});

	let currentSlug: string | null = null;

	const renderNotFound = (unknownSlug: string): void => {
		const fallbackEntry = structure.entries[0];
		const fallbackSlug = fallbackEntry?.slug ?? 'introduction';
		const fallbackTitle = fallbackEntry?.title ?? 'Introduction';
		const escapedSlug = escapeHtml(unknownSlug || window.location.hash);

		contentEl.innerHTML = [
			'<section class="docs-not-found" aria-labelledby="docs-not-found-title">',
			'  <h1 id="docs-not-found-title">Documentation page not found</h1>',
			`  <p>No documentation page matches <code>${escapedSlug}</code>.</p>`,
			`  <p><a class="btn btn-primary" href="#${escapeHtml(fallbackSlug)}">Back to ${escapeHtml(fallbackTitle)}</a></p>`,
			'</section>',
		].join('\n');

		syncActiveSidebarLink(sidebarEl, null);
		currentSlug = null;
		document.title = `Page Not Found — ${DOCS_TITLE_SUFFIX}`;
		window.scrollTo(0, 0);
	};

	const renderPage = (entry: DocEntry, anchor?: string): void => {
		const markdown = docsByFile.get(entry.file);
		if (markdown === undefined) {
			renderNotFound(entry.slug);
			return;
		}

		const bodyHtml = renderMarkdown(markdown);
		const pagerHtml = renderDocsPager(structure, entry.slug);
		contentEl.innerHTML = pagerHtml ? `${bodyHtml}\n${pagerHtml}` : bodyHtml;

		currentSlug = entry.slug;
		syncActiveSidebarLink(sidebarEl, entry.slug);
		document.title = `${entry.title} — ${DOCS_TITLE_SUFFIX}`;

		if (anchor) {
			const target = findHeadingInContent(contentEl, anchor);
			if (target) {
				target.scrollIntoView({ block: 'start' });
				return;
			}
		}

		window.scrollTo(0, 0);
	};

	const renderCurrentRoute = (): void => {
		const route = resolveDocRoute(window.location.hash, structure);
		if (route.kind === 'page') {
			renderPage(route.entry, route.anchor);
			return;
		}

		if (route.rawSlug === 'main-content') {
			if (currentSlug !== null) {
				return;
			}
			if (structure.entries.length > 0) {
				renderPage(structure.entries[0]);
				return;
			}
		}

		if (
			currentSlug !== null &&
			!route.anchor &&
			!route.rawSlug.includes('/')
		) {
			const target = findHeadingInContent(contentEl, route.rawSlug);
			if (target) {
				target.scrollIntoView({ block: 'start' });
				return;
			}
		}

		renderNotFound(route.rawSlug || window.location.hash);
	};

	window.addEventListener('hashchange', renderCurrentRoute);
	renderCurrentRoute();
}

if (document.readyState === 'loading') {
	document.addEventListener('DOMContentLoaded', initDocumentation, {
		once: true,
	});
} else {
	initDocumentation();
}
