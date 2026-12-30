import { escapeHtml } from './highlight';

export interface DocEntry {
	slug: string;
	file: string;
	title: string;
	section: string;
}

export interface DocSection {
	title: string;
	entries: DocEntry[];
}

export interface DocStructure {
	title: string;
	sections: DocSection[];
	entries: DocEntry[];
}

export type DocRouteResult =
	| { kind: 'page'; entry: DocEntry; anchor?: string }
	| { kind: 'unknown'; rawSlug: string; anchor?: string };

const DEFAULT_TITLE = 'Documentation';

function isExcludedDocFile(normalizedFile: string): boolean {
	if (normalizedFile.indexOf('..') !== -1 || normalizedFile.startsWith('/')) {
		return true;
	}
	const lower = normalizedFile.toLowerCase();
	return lower === 'roadmap/website-spec.md' || lower.endsWith('website-spec.md');
}

function isExcludedSlugKey(normalizedKey: string): boolean {
	if (normalizedKey.indexOf('..') !== -1 || normalizedKey.startsWith('/')) {
		return true;
	}
	const lower = normalizedKey.toLowerCase();
	return lower === 'roadmap/website-spec' || lower.endsWith('website-spec');
}

function safeDecodeURIComponent(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

export function parseDocsStructure(markdown: string): DocStructure {
	const lines = markdown.split(/\r?\n/);
	let docTitle = DEFAULT_TITLE;
	let hasTitle = false;
	let currentSectionTitle = DEFAULT_TITLE;

	const sectionOrder: DocSection[] = [];
	const sectionByTitle = new Map<string, DocSection>();
	const seenFiles = new Set<string>();
	const entries: DocEntry[] = [];

	const getOrCreateSection = (sectionTitle: string): DocSection => {
		let section = sectionByTitle.get(sectionTitle);
		if (!section) {
			section = { title: sectionTitle, entries: [] };
			sectionByTitle.set(sectionTitle, section);
			sectionOrder.push(section);
		}
		return section;
	};

	for (let i = 0; i < lines.length; i += 1) {
		const line = lines[i];

		const h1Match = line.match(/^#\s+(.+?)\s*$/);
		if (h1Match && !hasTitle) {
			docTitle = h1Match[1].trim() || DEFAULT_TITLE;
			hasTitle = true;
			continue;
		}

		const h2Match = line.match(/^##\s+(.+?)\s*$/);
		if (h2Match) {
			currentSectionTitle = h2Match[1].trim() || DEFAULT_TITLE;
			continue;
		}

		const entryMatch = line.match(/^\s*-\s+`([^`]+\.md)`\s*:\s*(.+?)\s*$/);
		if (!entryMatch) {
			continue;
		}

		const normalizedFile = entryMatch[1].replace(/\\/g, '/').replace(/^\.\//, '');
		const entryTitle = entryMatch[2].trim();

		if (isExcludedDocFile(normalizedFile) || seenFiles.has(normalizedFile)) {
			continue;
		}
		seenFiles.add(normalizedFile);

		const slug = normalizedFile.replace(/\.md$/i, '');
		const entry: DocEntry = {
			slug,
			file: normalizedFile,
			title: entryTitle,
			section: currentSectionTitle,
		};

		const section = getOrCreateSection(currentSectionTitle);
		section.entries.push(entry);
		entries.push(entry);
	}

	const sections = sectionOrder.filter((section) => section.entries.length > 0);
	return {
		title: docTitle,
		sections,
		entries,
	};
}

export function resolveDocRoute(
	rawHash: string,
	structure: DocStructure,
): DocRouteResult {
	const cleaned = rawHash.trim().replace(/^#/, '').trim();
	if (!cleaned) {
		if (structure.entries.length > 0) {
			return { kind: 'page', entry: structure.entries[0] };
		}
		return { kind: 'unknown', rawSlug: '' };
	}

	const normalizedHash = cleaned.replace(/\\/g, '/').replace(/^\.\//, '');
	if (isExcludedSlugKey(normalizedHash.replace(/\.md$/i, ''))) {
		return { kind: 'unknown', rawSlug: cleaned };
	}

	const slashIndex = normalizedHash.indexOf('/');
	const rawSlug =
		slashIndex === -1 ? normalizedHash : normalizedHash.slice(0, slashIndex);
	const rawAnchor =
		slashIndex === -1 ? '' : normalizedHash.slice(slashIndex + 1);
	const anchor = rawAnchor ? safeDecodeURIComponent(rawAnchor) : undefined;

	const decodedSlug = safeDecodeURIComponent(rawSlug);
	const lookupKey = decodedSlug
		.replace(/\\/g, '/')
		.replace(/^\.\//, '')
		.replace(/\.md$/i, '');

	if (!lookupKey || isExcludedSlugKey(lookupKey)) {
		return anchor
			? { kind: 'unknown', rawSlug, anchor }
			: { kind: 'unknown', rawSlug };
	}

	// Exact match first
	for (let i = 0; i < structure.entries.length; i += 1) {
		const entry = structure.entries[i];
		if (entry.slug === lookupKey) {
			return anchor
				? { kind: 'page', entry, anchor }
				: { kind: 'page', entry };
		}
	}

	// Case-insensitive fallback
	const lowerKey = lookupKey.toLowerCase();
	for (let i = 0; i < structure.entries.length; i += 1) {
		const entry = structure.entries[i];
		if (entry.slug.toLowerCase() === lowerKey) {
			return anchor
				? { kind: 'page', entry, anchor }
				: { kind: 'page', entry };
		}
	}

	return anchor
		? { kind: 'unknown', rawSlug, anchor }
		: { kind: 'unknown', rawSlug };
}

export function renderDocsSidebar(
	structure: DocStructure,
	activeSlug?: string,
): string {
	return structure.sections
		.map((section) => {
			const items = section.entries
				.map((entry) => {
					const isActive = activeSlug !== undefined && entry.slug === activeSlug;
					const className = isActive
						? 'docs-sidebar-link is-active'
						: 'docs-sidebar-link';
					const ariaCurrent = isActive ? ' aria-current="page"' : '';
					return `<li><a class="${className}" href="#${escapeHtml(entry.slug)}"${ariaCurrent}>${escapeHtml(entry.title)}</a></li>`;
				})
				.join('');
			return [
				'<div class="docs-sidebar-group">',
				`<h2 class="docs-sidebar-heading">${escapeHtml(section.title)}</h2>`,
				`<ul class="docs-sidebar-list">${items}</ul>`,
				'</div>',
			].join('');
		})
		.join('');
}

export function renderDocsPager(
	structure: DocStructure,
	activeSlug: string,
): string {
	const index = structure.entries.findIndex((entry) => entry.slug === activeSlug);
	if (index === -1) {
		return '';
	}

	const prev = index > 0 ? structure.entries[index - 1] : null;
	const next =
		index + 1 < structure.entries.length ? structure.entries[index + 1] : null;

	if (!prev && !next) {
		return '';
	}

	const parts: string[] = [];
	if (prev) {
		parts.push(
			`<a class="docs-pager-link docs-pager-prev" href="#${escapeHtml(prev.slug)}"><span class="docs-pager-label">Previous</span><span class="docs-pager-title">${escapeHtml(prev.title)}</span></a>`,
		);
	}
	if (next) {
		parts.push(
			`<a class="docs-pager-link docs-pager-next" href="#${escapeHtml(next.slug)}"><span class="docs-pager-label">Next</span><span class="docs-pager-title">${escapeHtml(next.title)}</span></a>`,
		);
	}

	return `<nav class="docs-pager" aria-label="Documentation pagination">${parts.join('')}</nav>`;
}
