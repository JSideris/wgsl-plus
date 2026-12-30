import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	BRAND,
	FOOTER_META,
	NAV_LINKS,
	type PageId,
	renderFooter,
	renderHeader,
	renderSkipLink,
} from '../components/chrome';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(REPO_ROOT, 'site');

interface PageSpec {
	id: PageId;
	file: string;
	href: string;
}

const ENTRYPOINTS: readonly PageSpec[] = [
	{ id: 'home', file: 'index.html', href: 'index.html' },
	{ id: 'docs', file: 'documentation.html', href: 'documentation.html' },
	{ id: 'examples', file: 'showcase.html', href: 'showcase.html' },
	{ id: 'benchmarks', file: 'benchmarks.html', href: 'benchmarks.html' },
];

function extractUrls(html: string): string[] {
	const urls: string[] = [];
	const regex = /\b(?:href|src)="([^"]+)"/g;
	let match: RegExpExecArray | null;
	while ((match = regex.exec(html)) !== null) {
		urls.push(match[1]);
	}
	return urls;
}

function assertRelativeInternalUrls(html: string, label: string): void {
	const urls = extractUrls(html);
	expect(urls.length).toBeGreaterThan(0);
	for (const url of urls) {
		if (
			url.startsWith('https://') ||
			url.startsWith('http://') ||
			url.startsWith('mailto:') ||
			url.startsWith('#')
		) {
			continue;
		}
		expect({ label, url, startsWithSlash: url.startsWith('/') }).toEqual({
			label,
			url,
			startsWithSlash: false,
		});
	}
}

describe('Website entrypoints and shared chrome', () => {
	const pageHtml = new Map<PageId, string>();

	beforeAll(() => {
		for (const entry of ENTRYPOINTS) {
			const fullPath = path.join(SITE_DIR, entry.file);
			expect(fs.existsSync(fullPath)).toBe(true);
			pageHtml.set(entry.id, fs.readFileSync(fullPath, 'utf8'));
		}
	});

	test('all four HTML entrypoints declare lang="en", unique title/description, skip link, and main landmark', () => {
		const titles = new Set<string>();
		const descriptions = new Set<string>();

		for (const entry of ENTRYPOINTS) {
			const html = pageHtml.get(entry.id) ?? '';
			expect(html).toMatch(/<html\s+lang="en">/i);

			const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
			expect(titleMatch).not.toBeNull();
			const title = (titleMatch?.[1] ?? '').trim();
			expect(title.length).toBeGreaterThan(0);
			titles.add(title);

			const descMatch = html.match(
				/<meta\s+name="description"\s+content="([^"]+)"/i,
			);
			expect(descMatch).not.toBeNull();
			const desc = (descMatch?.[1] ?? '').trim();
			expect(desc.length).toBeGreaterThan(0);
			descriptions.add(desc);

			expect(html).toContain('class="skip-link" href="#main-content"');
			expect(html).toMatch(/<main\s+id="main-content"/);
			expect(html).toContain(`data-page="${entry.id}"`);
		}

		expect(titles.size).toBe(ENTRYPOINTS.length);
		expect(descriptions.size).toBe(ENTRYPOINTS.length);
	});

	test.each(ENTRYPOINTS)(
		'navigation chrome and active state match for $file',
		(entry) => {
			const renderedHeader = renderHeader(entry.id);
			const html = pageHtml.get(entry.id) ?? '';

			for (const markup of [renderedHeader, html]) {
				expect(markup).toContain(
					`<a class="brand-link" href="${BRAND.href}">${BRAND.label}</a>`,
				);

				expect(markup).toMatch(/<button[\s\S]*?class="nav-toggle"/);
				expect(markup).toContain('aria-controls="site-nav-menu"');
				expect(markup).toContain('aria-expanded="false"');

				for (const link of NAV_LINKS) {
					expect(markup).toContain(`href="${link.href}"`);
					expect(markup).toContain(`>${link.label}<`);
				}

				const currentMatches = markup.match(/aria-current="page"/g) ?? [];
				expect(currentMatches).toHaveLength(1);

				const activeAnchorPattern = new RegExp(
					`<a[^>]*href="${entry.href.replace('.', '\\.')}"[^>]*aria-current="page"`,
				);
				expect(markup).toMatch(activeAnchorPattern);
			}
		},
	);

	test('footer includes MIT license, 2025 copyright, author, repo/issues/npm links, and related project', () => {
		const renderedFooter = renderFooter();
		const sources = [
			renderedFooter,
			...ENTRYPOINTS.map((e) => pageHtml.get(e.id) ?? ''),
		];

		for (const markup of sources) {
			expect(markup).toContain(FOOTER_META.license);
			expect(markup).toContain(FOOTER_META.licenseUrl);
			expect(markup).toContain(FOOTER_META.copyrightYear);
			expect(markup).toContain(FOOTER_META.author);
			expect(markup).toContain(FOOTER_META.repoUrl);
			expect(markup).toContain(FOOTER_META.issuesUrl);
			expect(markup).toContain(FOOTER_META.npmUrl);
			expect(markup).toContain(FOOTER_META.related.label);
			expect(markup).toContain(FOOTER_META.related.href);
		}
	});

	test('all internal href and src attributes use relative URLs (no leading slash)', () => {
		assertRelativeInternalUrls(renderSkipLink(), 'renderSkipLink');
		assertRelativeInternalUrls(renderFooter(), 'renderFooter');

		for (const entry of ENTRYPOINTS) {
			assertRelativeInternalUrls(renderHeader(entry.id), `renderHeader(${entry.id})`);
			assertRelativeInternalUrls(pageHtml.get(entry.id) ?? '', entry.file);
		}
	});

	test('site-base.css defines required design tokens, focus styles, reduced motion, and responsive breakpoints', () => {
		const cssPath = path.join(SITE_DIR, 'styles', 'site-base.css');
		const css = fs.readFileSync(cssPath, 'utf8');

		const requiredTokens = [
			'--bg-deep:',
			'--bg-panel:',
			'--bg-elevated:',
			'--ink:',
			'--ink-muted:',
			'--accent:',
			'--accent-secondary:',
			'--danger:',
			'--border:',
			'--code-bg:',
			'--font-display:',
			'--font-body:',
			'--font-mono:',
			'--radius:',
			'--nav-height:',
			'--shadow-soft:',
		];

		for (const token of requiredTokens) {
			expect(css).toContain(token);
		}

		expect(css).toContain(':focus-visible');
		expect(css).toContain('prefers-reduced-motion: reduce');
		expect(css).toContain('max-width: 768px');
		expect(css).toContain('min-width: 1200px');
	});

	test('scripts/generate-llms-txt.js emits relative llms.txt and llms-full.txt while excluding website-spec.md', () => {
		const scriptPath = path.join(REPO_ROOT, 'scripts', 'generate-llms-txt.js');
		const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-llms-'));

		try {
			fs.copyFileSync(
				path.join(REPO_ROOT, 'package.json'),
				path.join(tempRoot, 'package.json'),
			);
			fs.copyFileSync(
				path.join(REPO_ROOT, 'readme.md'),
				path.join(tempRoot, 'readme.md'),
			);
			fs.mkdirSync(path.join(tempRoot, 'docs', 'roadmap'), { recursive: true });
			fs.writeFileSync(
				path.join(tempRoot, 'docs', 'roadmap', 'website-spec.md'),
				'# SECRET_SPEC_SENTINEL\nDo not include this file.',
				'utf8',
			);

			// Phase 1 fallback mode (no docs/structure.md yet)
			execFileSync(process.execPath, [scriptPath, tempRoot], { stdio: 'pipe' });

			const llmsTxt = fs.readFileSync(
				path.join(tempRoot, 'site', 'public', 'llms.txt'),
				'utf8',
			);
			const llmsFullTxt = fs.readFileSync(
				path.join(tempRoot, 'site', 'public', 'llms-full.txt'),
				'utf8',
			);

			expect(llmsTxt).toContain('# wgsl-plus');
			expect(llmsTxt).toContain('1.1.0');
			expect(llmsTxt).toContain('(index.html)');
			expect(llmsTxt).toContain('(documentation.html#introduction)');
			expect(llmsTxt).toContain('(showcase.html)');
			expect(llmsTxt).toContain('(benchmarks.html)');
			expect(llmsTxt).toContain('(llms-full.txt)');
			expect(llmsTxt).not.toContain('(/llms');
			expect(llmsTxt).not.toContain('(/index.html');
			expect(llmsFullTxt).toContain('wgsl-plus');
			expect(llmsFullTxt).not.toContain('SECRET_SPEC_SENTINEL');

			// Structured mode (with docs/structure.md, including an excluded spec entry)
			fs.writeFileSync(
				path.join(tempRoot, 'docs', 'introduction.md'),
				'# Introduction\n\nWGSL+ intro doc body.',
				'utf8',
			);
			fs.writeFileSync(
				path.join(tempRoot, 'docs', 'structure.md'),
				[
					'# Documentation Structure: wgsl-plus',
					'## Getting Started',
					'- `introduction.md`: Introduction',
					'- `roadmap/website-spec.md`: Website Spec',
				].join('\n'),
				'utf8',
			);

			execFileSync(process.execPath, [scriptPath, tempRoot], { stdio: 'pipe' });

			const structuredLlms = fs.readFileSync(
				path.join(tempRoot, 'site', 'public', 'llms.txt'),
				'utf8',
			);
			const structuredFull = fs.readFileSync(
				path.join(tempRoot, 'site', 'public', 'llms-full.txt'),
				'utf8',
			);

			expect(structuredLlms).toContain('[Introduction](documentation.html#introduction)');
			expect(structuredLlms).not.toContain('website-spec');
			expect(structuredFull).toContain('WGSL+ intro doc body.');
			expect(structuredFull).not.toContain('SECRET_SPEC_SENTINEL');
		} finally {
			fs.rmSync(tempRoot, { recursive: true, force: true });
		}
	});
});
