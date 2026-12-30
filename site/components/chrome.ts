export type PageId = 'home' | 'docs' | 'examples' | 'benchmarks';

export interface NavLink {
	id?: PageId;
	label: string;
	href: string;
	external?: boolean;
}

export const BRAND = {
	label: 'WGSL+',
	href: 'index.html',
} as const;

export const NAV_LINKS: readonly NavLink[] = [
	{ id: 'home', label: 'Home', href: 'index.html' },
	{ id: 'docs', label: 'Docs', href: 'documentation.html' },
	{ id: 'examples', label: 'Examples', href: 'showcase.html' },
	{ id: 'benchmarks', label: 'Benchmarks', href: 'benchmarks.html' },
	{
		label: 'GitHub',
		href: 'https://github.com/JSideris/wgsl-plus',
		external: true,
	},
	{
		label: 'npm',
		href: 'https://www.npmjs.com/package/wgsl-plus',
		external: true,
	},
] as const;

export const FOOTER_META = {
	license: 'MIT License',
	licenseUrl: 'https://github.com/JSideris/wgsl-plus/blob/master/LICENSE',
	copyrightYear: '2025',
	author: 'Joshua Sideris',
	repoUrl: 'https://github.com/JSideris/wgsl-plus',
	issuesUrl: 'https://github.com/JSideris/wgsl-plus/issues',
	npmUrl: 'https://www.npmjs.com/package/wgsl-plus',
	related: {
		label: 'simple-compute-shaders',
		href: 'https://www.npmjs.com/package/simple-compute-shaders',
	},
} as const;

export function isPageId(value: string | undefined): value is PageId {
	return value === 'home' || value === 'docs' || value === 'examples' || value === 'benchmarks';
}

export function renderSkipLink(): string {
	return '<a class="skip-link" href="#main-content">Skip to main content</a>';
}

export function renderHeader(activePage: PageId): string {
	const itemsHtml = NAV_LINKS.map((link) => {
		const isActive = link.id === activePage;
		const classes = ['nav-link'];
		if (isActive) {
			classes.push('is-active');
		}
		if (link.external) {
			classes.push('nav-link-external');
		}

		const attrs = [`class="${classes.join(' ')}"`, `href="${link.href}"`];
		if (isActive) {
			attrs.push('aria-current="page"');
		}
		if (link.external) {
			attrs.push('target="_blank"', 'rel="noopener noreferrer"');
		}

		return `<li class="nav-item"><a ${attrs.join(' ')}>${link.label}</a></li>`;
	}).join('');

	return [
		'<header class="site-header" data-site-header>',
		'  <div class="site-header-inner">',
		`    <a class="brand-link" href="${BRAND.href}">${BRAND.label}</a>`,
		'    <button type="button" class="nav-toggle" aria-expanded="false" aria-controls="site-nav-menu" aria-label="Toggle navigation">',
		'      <span class="nav-toggle-bars" aria-hidden="true"><span></span><span></span><span></span></span>',
		'      <span class="sr-only">Menu</span>',
		'    </button>',
		'    <nav id="site-nav-menu" class="site-nav" aria-label="Primary">',
		`      <ul class="nav-list">${itemsHtml}</ul>`,
		'    </nav>',
		'  </div>',
		'</header>',
	].join('\n');
}

export function renderFooter(): string {
	return [
		'<footer class="site-footer" data-site-footer>',
		'  <div class="site-footer-inner">',
		'    <p class="footer-legal">',
		`      <a href="${FOOTER_META.licenseUrl}" target="_blank" rel="noopener noreferrer">${FOOTER_META.license}</a>`,
		`      <span aria-hidden="true"> &middot; </span>`,
		`      Copyright (c) ${FOOTER_META.copyrightYear} ${FOOTER_META.author}`,
		'    </p>',
		'    <ul class="footer-links" aria-label="Project links">',
		`      <li><a href="${FOOTER_META.repoUrl}" target="_blank" rel="noopener noreferrer">GitHub</a></li>`,
		`      <li><a href="${FOOTER_META.issuesUrl}" target="_blank" rel="noopener noreferrer">Issues</a></li>`,
		`      <li><a href="${FOOTER_META.npmUrl}" target="_blank" rel="noopener noreferrer">npm</a></li>`,
		`      <li class="footer-related">See also: <a href="${FOOTER_META.related.href}" target="_blank" rel="noopener noreferrer">${FOOTER_META.related.label}</a></li>`,
		'    </ul>',
		'  </div>',
		'</footer>',
	].join('\n');
}

export function mountChrome(activePage: PageId, rootDoc: Document = document): void {
	const headerSlot = rootDoc.getElementById('site-header-slot');
	if (headerSlot && !headerSlot.querySelector('[data-site-header]')) {
		headerSlot.innerHTML = renderHeader(activePage);
	}

	const footerSlot = rootDoc.getElementById('site-footer-slot');
	if (footerSlot && !footerSlot.querySelector('[data-site-footer]')) {
		footerSlot.innerHTML = renderFooter();
	}

	const headerEl = rootDoc.querySelector<HTMLElement>('[data-site-header]');
	if (!headerEl || headerEl.dataset.chromeBound === 'true') {
		return;
	}

	const toggleBtn = headerEl.querySelector<HTMLButtonElement>('.nav-toggle');
	const navMenu = headerEl.querySelector<HTMLElement>('#site-nav-menu');
	if (!toggleBtn || !navMenu) {
		return;
	}

	headerEl.dataset.chromeBound = 'true';

	const setOpen = (open: boolean): void => {
		toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
		navMenu.classList.toggle('is-open', open);
	};

	toggleBtn.addEventListener('click', () => {
		const isExpanded = toggleBtn.getAttribute('aria-expanded') === 'true';
		setOpen(!isExpanded);
	});

	navMenu.addEventListener('click', (event) => {
		const target = event.target as HTMLElement | null;
		if (target && target.closest('a')) {
			setOpen(false);
		}
	});

	rootDoc.addEventListener('keydown', (event) => {
		if (event.key === 'Escape' && navMenu.classList.contains('is-open')) {
			setOpen(false);
			toggleBtn.focus();
		}
	});
}
