import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { BRAND, FOOTER_META, NAV_LINKS, type PageId } from '../components/chrome';
import { parseDocsStructure } from '../utils/docs-structure';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(REPO_ROOT, 'site');
const PUBLIC_DIR = path.join(SITE_DIR, 'public');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');

interface EntrypointExpectation {
	id: PageId;
	file: string;
	expectedTitle: string;
	expectedOgUrl: string;
}

const ENTRYPOINTS: readonly EntrypointExpectation[] = [
	{
		id: 'home',
		file: 'index.html',
		expectedTitle: 'WGSL+ — C-Style Preprocessing & Linking for WebGPU Shaders',
		expectedOgUrl: 'https://jsideris.github.io/wgsl-plus/',
	},
	{
		id: 'docs',
		file: 'documentation.html',
		expectedTitle: 'Documentation — WGSL+',
		expectedOgUrl: 'https://jsideris.github.io/wgsl-plus/documentation.html',
	},
	{
		id: 'examples',
		file: 'showcase.html',
		expectedTitle: 'Examples — WGSL+',
		expectedOgUrl: 'https://jsideris.github.io/wgsl-plus/showcase.html',
	},
	{
		id: 'benchmarks',
		file: 'benchmarks.html',
		expectedTitle: 'Benchmarks — WGSL+',
		expectedOgUrl: 'https://jsideris.github.io/wgsl-plus/benchmarks.html',
	},
];

const SOCIAL_CARD_URL = 'https://jsideris.github.io/wgsl-plus/social-card.png';

interface HtmlTag {
	raw: string;
	attrs: Record<string, string>;
}

function decodeHtmlEntities(value: string): string {
	return value
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'");
}

function parseAttributes(tagText: string): Record<string, string> {
	const attrs: Record<string, string> = {};
	const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*"([^"]*)"/g;
	let match: RegExpExecArray | null;
	while ((match = attrRegex.exec(tagText)) !== null) {
		attrs[match[1].toLowerCase()] = decodeHtmlEntities(match[2]);
	}
	return attrs;
}

function extractTags(html: string, tagName: string): HtmlTag[] {
	const tags: HtmlTag[] = [];
	const regex = new RegExp(`<${tagName}\\b[^>]*>`, 'gi');
	let match: RegExpExecArray | null;
	while ((match = regex.exec(html)) !== null) {
		tags.push({
			raw: match[0],
			attrs: parseAttributes(match[0]),
		});
	}
	return tags;
}

function findMetaByName(metaTags: readonly HtmlTag[], name: string): HtmlTag | undefined {
	const target = name.toLowerCase();
	for (const tag of metaTags) {
		if ((tag.attrs.name || '').toLowerCase() === target) {
			return tag;
		}
	}
	return undefined;
}

function findMetaByProperty(metaTags: readonly HtmlTag[], prop: string): HtmlTag | undefined {
	const target = prop.toLowerCase();
	for (const tag of metaTags) {
		if ((tag.attrs.property || '').toLowerCase() === target) {
			return tag;
		}
	}
	return undefined;
}

function readTitle(html: string): string {
	const match = html.match(/<title>([\s\S]*?)<\/title>/i);
	expect(match).not.toBeNull();
	return decodeHtmlEntities((match ? match[1] : '').trim());
}

function collectTsFiles(dir: string, excludedDir: string): string[] {
	const results: string[] = [];
	const entries = fs.readdirSync(dir, { withFileTypes: true });
	for (const entry of entries) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (path.resolve(fullPath) === path.resolve(excludedDir)) {
				continue;
			}
			const nested = collectTsFiles(fullPath, excludedDir);
			for (const item of nested) {
				results.push(item);
			}
		} else if (entry.isFile() && entry.name.endsWith('.ts')) {
			results.push(fullPath);
		}
	}
	return results;
}

function extractModuleSpecifiers(fileName: string, source: string): string[] {
	const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
	const specifiers: string[] = [];

	const visit = (node: ts.Node): void => {
		if (
			(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
			node.moduleSpecifier &&
			ts.isStringLiteral(node.moduleSpecifier)
		) {
			specifiers.push(node.moduleSpecifier.text);
		} else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
			const arg = node.arguments[0];
			if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
				const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
				const isRequireCall =
					ts.isIdentifier(node.expression) && node.expression.text === 'require';
				if (isDynamicImport || isRequireCall) {
					specifiers.push(arg.text);
				}
			}
		}
		ts.forEachChild(node, visit);
	};

	visit(sourceFile);
	return specifiers;
}

describe('1. SEO, OpenGraph, Twitter Card, Icon & Manifest <head> tags', () => {
	const htmlByPage = new Map<PageId, string>();

	beforeAll(() => {
		for (const entry of ENTRYPOINTS) {
			const filePath = path.join(SITE_DIR, entry.file);
			expect(fs.existsSync(filePath)).toBe(true);
			htmlByPage.set(entry.id, fs.readFileSync(filePath, 'utf8'));
		}
	});

	test('all four HTML entrypoints define unique titles, descriptions, theme-color, OG, Twitter, icon, and manifest tags', () => {
		const seenTitles = new Set<string>();
		const seenDescriptions = new Set<string>();

		for (const entry of ENTRYPOINTS) {
			const html = htmlByPage.get(entry.id) ?? '';
			const title = readTitle(html);
			expect(title).toBe(entry.expectedTitle);
			expect(seenTitles.has(title)).toBe(false);
			seenTitles.add(title);

			const metaTags = extractTags(html, 'meta');
			const descMeta = findMetaByName(metaTags, 'description');
			expect(descMeta).toBeDefined();
			const description = (descMeta?.attrs.content ?? '').trim();
			expect(description.length).toBeGreaterThan(20);
			expect(seenDescriptions.has(description)).toBe(false);
			seenDescriptions.add(description);

			// Keep name before content for chrome.test.ts compatibility
			expect(descMeta?.raw ?? '').toMatch(/name="description"[\s\S]*content="/i);

			expect(findMetaByName(metaTags, 'theme-color')?.attrs.content).toBe('#0e1218');
			expect(findMetaByProperty(metaTags, 'og:type')?.attrs.content).toBe('website');
			expect(findMetaByProperty(metaTags, 'og:site_name')?.attrs.content).toBe('wgsl-plus');
			expect(findMetaByProperty(metaTags, 'og:title')?.attrs.content).toBe(title);
			expect(findMetaByProperty(metaTags, 'og:description')?.attrs.content).toBe(description);
			expect(findMetaByProperty(metaTags, 'og:url')?.attrs.content).toBe(entry.expectedOgUrl);
			expect(findMetaByProperty(metaTags, 'og:image')?.attrs.content).toBe(SOCIAL_CARD_URL);
			expect(findMetaByProperty(metaTags, 'og:image:width')?.attrs.content).toBe('1200');
			expect(findMetaByProperty(metaTags, 'og:image:height')?.attrs.content).toBe('630');
			expect((findMetaByProperty(metaTags, 'og:image:alt')?.attrs.content ?? '').trim().length).toBeGreaterThan(
				0,
			);

			expect(findMetaByName(metaTags, 'twitter:card')?.attrs.content).toBe('summary_large_image');
			expect(findMetaByName(metaTags, 'twitter:title')?.attrs.content).toBe(title);
			expect(findMetaByName(metaTags, 'twitter:description')?.attrs.content).toBe(description);
			expect(findMetaByName(metaTags, 'twitter:image')?.attrs.content).toBe(SOCIAL_CARD_URL);

			const linkTags = extractTags(html, 'link');
			const icoLink = linkTags.find(
				(t) => t.attrs.rel === 'icon' && t.attrs.href === './favicon.ico',
			);
			expect(icoLink).toBeDefined();
			expect(icoLink?.attrs.sizes).toBe('32x32');

			const svgLink = linkTags.find(
				(t) => t.attrs.rel === 'icon' && t.attrs.href === './favicon.svg',
			);
			expect(svgLink).toBeDefined();
			expect(svgLink?.attrs.type).toBe('image/svg+xml');

			const appleLink = linkTags.find(
				(t) => t.attrs.rel === 'apple-touch-icon' && t.attrs.href === './apple-touch-icon.png',
			);
			expect(appleLink).toBeDefined();

			const manifestLink = linkTags.find(
				(t) => t.attrs.rel === 'manifest' && t.attrs.href === './site.webmanifest',
			);
			expect(manifestLink).toBeDefined();
		}
	});

	test('any <img> tags across all four HTML entrypoints declare a non-empty alt attribute', () => {
		for (const entry of ENTRYPOINTS) {
			const html = htmlByPage.get(entry.id) ?? '';
			const imgTags = extractTags(html, 'img');
			for (const img of imgTags) {
				expect((img.attrs.alt ?? '').trim().length).toBeGreaterThan(0);
			}
		}
	});
});

describe('2. Binary & JSON brand assets in site/public/', () => {
	test('site/public/site.webmanifest is valid JSON with expected PWA fields and existing relative icons', () => {
		const manifestPath = path.join(PUBLIC_DIR, 'site.webmanifest');
		expect(fs.existsSync(manifestPath)).toBe(true);

		const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
			name: string;
			short_name: string;
			start_url: string;
			scope: string;
			display: string;
			background_color: string;
			theme_color: string;
			icons: Array<{ src: string; sizes: string; type: string }>;
		};

		expect(manifest.name).toBe('WGSL-Plus');
		expect(manifest.short_name).toBe('WGSL+');
		expect(manifest.start_url).toBe('./');
		expect(manifest.scope).toBe('./');
		expect(manifest.display).toBe('standalone');
		expect(manifest.background_color).toBe('#0e1218');
		expect(manifest.theme_color).toBe('#0e1218');
		expect(Array.isArray(manifest.icons)).toBe(true);
		expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

		const requiredIcons = [
			{ src: './icon-192.png', sizes: '192x192', type: 'image/png' },
			{ src: './icon-512.png', sizes: '512x512', type: 'image/png' },
			{ src: './favicon.svg', sizes: 'any', type: 'image/svg+xml' },
		];
		for (const required of requiredIcons) {
			const found = manifest.icons.find(
				(icon) =>
					icon.src === required.src &&
					icon.sizes === required.sizes &&
					icon.type === required.type,
			);
			expect(found).toBeDefined();
		}

		for (const icon of manifest.icons) {
			expect(icon.src.startsWith('/')).toBe(false);
			const relSrc = icon.src.replace(/^\.\//, '');
			expect(fs.existsSync(path.join(PUBLIC_DIR, relSrc))).toBe(true);
		}
	});

	test('site/public/favicon.svg is valid SVG using brand design-token colors', () => {
		const svgPath = path.join(PUBLIC_DIR, 'favicon.svg');
		expect(fs.existsSync(svgPath)).toBe(true);
		const svg = fs.readFileSync(svgPath, 'utf8');

		expect(svg).toContain('<svg');
		expect(svg).toContain('</svg>');
		expect(svg).toMatch(/\bviewBox="[^"]+"/);
		expect(svg.toLowerCase()).toContain('#0e1218');
		expect(svg.toLowerCase()).toContain('#2ec4b6');
		expect(svg.toLowerCase()).toContain('#f0a202');
	});

	test('site/public/favicon.ico has a valid ICO header and 32x32 entry', () => {
		const icoPath = path.join(PUBLIC_DIR, 'favicon.ico');
		expect(fs.existsSync(icoPath)).toBe(true);
		const buf = fs.readFileSync(icoPath);

		expect(buf.length).toBeGreaterThanOrEqual(22);
		expect(buf[0]).toBe(0x00);
		expect(buf[1]).toBe(0x00);
		expect(buf[2]).toBe(0x01);
		expect(buf[3]).toBe(0x00);
		expect(buf.readUInt16LE(4)).toBeGreaterThanOrEqual(1);
		expect(buf[6]).toBe(32);
		expect(buf[7]).toBe(32);
	});

	test('PNG icons and social card have valid PNG signatures and exact IHDR dimensions', () => {
		const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		const expectedPngs: readonly { file: string; width: number; height: number }[] = [
			{ file: 'icon-192.png', width: 192, height: 192 },
			{ file: 'icon-512.png', width: 512, height: 512 },
			{ file: 'apple-touch-icon.png', width: 180, height: 180 },
			{ file: 'social-card.png', width: 1200, height: 630 },
		];

		for (const item of expectedPngs) {
			const filePath = path.join(PUBLIC_DIR, item.file);
			expect(fs.existsSync(filePath)).toBe(true);
			const buf = fs.readFileSync(filePath);
			expect(buf.length).toBeGreaterThan(24);
			expect(buf.subarray(0, 8).equals(pngMagic)).toBe(true);
			expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
			expect(buf.readUInt32BE(16)).toBe(item.width);
			expect(buf.readUInt32BE(20)).toBe(item.height);
		}
	});
});

describe('3. Navigation & local asset link integrity', () => {
	test('all internal href and src attributes across all four HTML entrypoints are relative and resolve to existing files', () => {
		const urlRegex = /\b(?:href|src)="([^"]+)"/g;

		for (const entry of ENTRYPOINTS) {
			const html = fs.readFileSync(path.join(SITE_DIR, entry.file), 'utf8');
			let match: RegExpExecArray | null;
			while ((match = urlRegex.exec(html)) !== null) {
				const rawUrl = match[1];
				if (
					rawUrl.startsWith('https://') ||
					rawUrl.startsWith('http://') ||
					rawUrl.startsWith('mailto:') ||
					rawUrl.startsWith('#')
				) {
					continue;
				}
				expect(rawUrl.startsWith('/')).toBe(false);

				const cleaned = rawUrl.split('#')[0].split('?')[0].replace(/^\.\//, '');
				const inSite = fs.existsSync(path.join(SITE_DIR, cleaned));
				const inPublic = fs.existsSync(path.join(PUBLIC_DIR, cleaned));
				expect({ page: entry.file, rawUrl, exists: inSite || inPublic }).toEqual({
					page: entry.file,
					rawUrl,
					exists: true,
				});
			}
		}
	});

	test('BRAND.href and all internal NAV_LINKS resolve to existing HTML entrypoints in site/', () => {
		expect(BRAND.href).toBe('index.html');
		expect(fs.existsSync(path.join(SITE_DIR, BRAND.href))).toBe(true);

		for (const link of NAV_LINKS) {
			if (link.external) {
				expect(link.href.startsWith('https://')).toBe(true);
				continue;
			}
			expect(link.href.startsWith('/')).toBe(false);
			expect(fs.existsSync(path.join(SITE_DIR, link.href))).toBe(true);
		}
	});
});

describe('4. Licensing, attribution, citation & contributors (§5.5)', () => {
	test('LICENSE, FOOTER_META, and all four HTML footers carry consistent MIT license and project links', () => {
		const licenseText = fs.readFileSync(path.join(REPO_ROOT, 'LICENSE'), 'utf8');
		expect(licenseText).toContain('MIT License');
		expect(licenseText).toContain('Copyright (c) 2025 Joshua Sideris');

		expect(FOOTER_META.license).toBe('MIT License');
		expect(FOOTER_META.copyrightYear).toBe('2025');
		expect(FOOTER_META.author).toBe('Joshua Sideris');
		expect(FOOTER_META.licenseUrl).toBe('https://github.com/JSideris/wgsl-plus/blob/master/LICENSE');
		expect(FOOTER_META.repoUrl).toBe('https://github.com/JSideris/wgsl-plus');
		expect(FOOTER_META.issuesUrl).toBe('https://github.com/JSideris/wgsl-plus/issues');
		expect(FOOTER_META.npmUrl).toBe('https://www.npmjs.com/package/wgsl-plus');
		expect(FOOTER_META.related.href).toBe('https://www.npmjs.com/package/simple-compute-shaders');
		expect(FOOTER_META.related.label).toBe('simple-compute-shaders');

		for (const entry of ENTRYPOINTS) {
			const html = fs.readFileSync(path.join(SITE_DIR, entry.file), 'utf8');
			expect(html).toContain('MIT License');
			expect(html).toContain('Copyright (c) 2025 Joshua Sideris');
			expect(html).toContain('https://github.com/JSideris/wgsl-plus/blob/master/LICENSE');
			expect(html).toContain('https://github.com/JSideris/wgsl-plus');
			expect(html).toContain('https://github.com/JSideris/wgsl-plus/issues');
			expect(html).toContain('https://www.npmjs.com/package/wgsl-plus');
			expect(html).toContain('https://www.npmjs.com/package/simple-compute-shaders');
			expect(html).toContain('simple-compute-shaders');
		}
	});

	test('docs/limitations.md includes contributors, PR policy, BibTeX citation without fabricated DOI, and third-party attribution', () => {
		const limitations = fs.readFileSync(path.join(DOCS_DIR, 'limitations.md'), 'utf8');

		expect(limitations).toContain('MIT License');
		expect(limitations).toContain('Copyright (c) 2025 Joshua Sideris');
		expect(limitations).toContain('https://github.com/JSideris/wgsl-plus');
		expect(limitations).toContain('https://github.com/JSideris/wgsl-plus/issues');
		expect(limitations).toContain('https://www.npmjs.com/package/wgsl-plus');
		expect(limitations).toContain('https://www.npmjs.com/package/simple-compute-shaders');
		expect(limitations).toContain('https://github.com/JSideris/wgsl-plus/graphs/contributors');
		expect(limitations).toContain(
			'Pull requests are welcome, but please ask permission before changing the usage significantly.',
		);

		expect(limitations).toContain('### Citation');
		expect(limitations).toContain('CITATION.cff');
		expect(limitations).toMatch(/does not currently include a `CITATION\.cff` file or DOI/i);

		const bibtexMatch = limitations.match(/```bibtex\r?\n([\s\S]*?)```/);
		expect(bibtexMatch).not.toBeNull();
		const bibtex = bibtexMatch ? bibtexMatch[1] : '';
		expect(bibtex).toContain('Joshua Sideris');
		expect(bibtex).toContain('wgsl-plus');
		expect(bibtex).toContain('1.1.0');
		expect(bibtex).toContain('2025');
		expect(bibtex).toContain('https://github.com/JSideris/wgsl-plus');
		expect(bibtex.toLowerCase()).not.toContain('doi');
		expect(bibtex).not.toMatch(/10\.\d{4,}\//);

		expect(limitations).toContain('### Third-Party Attribution');
		expect(limitations).toContain('commander');
		expect(limitations).toContain('Vite');
		expect(limitations).toContain('site/utils/highlight.ts');
		expect(limitations).toContain('Space Grotesk');
		expect(limitations).toContain('social-card.png');
	});
});

describe('5. LLM documentation generation (§6.3) & .gitignore rules', () => {
	test('scripts/generate-llms-txt.js emits ordered llms.txt & llms-full.txt with relative links and excludes website-spec.md', () => {
		const structureContent = fs.readFileSync(path.join(DOCS_DIR, 'structure.md'), 'utf8');
		const canonicalEntries = parseDocsStructure(structureContent).entries;
		expect(canonicalEntries.length).toBe(10);

		const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-metadata-llms-'));
		const forbiddenSentinel = '__WEBSITE_SPEC_FORBIDDEN_SENTINEL__';

		try {
			fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(tempRoot, 'package.json'));
			fs.copyFileSync(path.join(REPO_ROOT, 'readme.md'), path.join(tempRoot, 'readme.md'));

			const tempDocsDir = path.join(tempRoot, 'docs');
			const tempRoadmapDir = path.join(tempDocsDir, 'roadmap');
			fs.mkdirSync(tempRoadmapDir, { recursive: true });

			for (const entry of canonicalEntries) {
				fs.copyFileSync(
					path.join(DOCS_DIR, entry.file),
					path.join(tempDocsDir, entry.file),
				);
			}

			const injectedStructure = `${structureContent.trimEnd()}\n- \`roadmap/website-spec.md\`: Website Spec\n`;
			fs.writeFileSync(path.join(tempDocsDir, 'structure.md'), injectedStructure, 'utf8');
			fs.writeFileSync(
				path.join(tempRoadmapDir, 'website-spec.md'),
				`# Internal Website Spec\n\n${forbiddenSentinel}\n`,
				'utf8',
			);

			const scriptPath = path.join(REPO_ROOT, 'scripts', 'generate-llms-txt.js');
			execFileSync(process.execPath, [scriptPath, tempRoot], { stdio: 'pipe' });

			const llmsTxtPath = path.join(tempRoot, 'site', 'public', 'llms.txt');
			const llmsFullTxtPath = path.join(tempRoot, 'site', 'public', 'llms-full.txt');
			expect(fs.existsSync(llmsTxtPath)).toBe(true);
			expect(fs.existsSync(llmsFullTxtPath)).toBe(true);

			const llmsTxt = fs.readFileSync(llmsTxtPath, 'utf8');
			expect(llmsTxt).toContain('# wgsl-plus');
			expect(llmsTxt).toContain('1.1.0');
			expect(llmsTxt).toContain('MIT');
			expect(llmsTxt).toContain('https://jsideris.github.io/wgsl-plus/llms.txt');
			expect(llmsTxt).toContain('https://jsideris.github.io/wgsl-plus/llms-full.txt');

			expect(llmsTxt).toContain('(index.html)');
			expect(llmsTxt).toContain('(documentation.html#introduction)');
			expect(llmsTxt).toContain('(showcase.html)');
			expect(llmsTxt).toContain('(benchmarks.html)');
			expect(llmsTxt).toContain('(llms-full.txt)');

			const forbiddenOriginAbsolute = [
				'(/llms.txt',
				'(/llms-full.txt',
				'(/index.html',
				'(/documentation.html',
				'(/showcase.html',
				'(/benchmarks.html',
			];
			for (const badLink of forbiddenOriginAbsolute) {
				expect(llmsTxt).not.toContain(badLink);
			}

			const sectionsIdx = llmsTxt.indexOf('## Documentation Sections');
			expect(sectionsIdx).toBeGreaterThan(-1);
			let lastPos = sectionsIdx;
			for (const entry of canonicalEntries) {
				const token = `(documentation.html#${entry.slug})`;
				const pos = llmsTxt.indexOf(token, lastPos);
				expect({ slug: entry.slug, pos }).toEqual({
					slug: entry.slug,
					pos: expect.any(Number),
				});
				expect(pos).toBeGreaterThan(lastPos);
				lastPos = pos + token.length;
			}

			expect(llmsTxt).not.toContain('website-spec');
			expect(llmsTxt).not.toContain(forbiddenSentinel);

			const llmsFullTxt = fs.readFileSync(llmsFullTxtPath, 'utf8');
			let lastFullPos = -1;
			for (const entry of canonicalEntries) {
				const marker = `<!-- Source: docs/${entry.file} -->`;
				const pos = llmsFullTxt.indexOf(marker, lastFullPos + 1);
				expect(pos).toBeGreaterThan(lastFullPos);
				lastFullPos = pos;
			}
			expect(llmsFullTxt).not.toContain('website-spec');
			expect(llmsFullTxt).not.toContain(forbiddenSentinel);
		} finally {
			fs.rmSync(tempRoot, { recursive: true, force: true });
		}
	});

	test('.gitignore ignores generated outputs without ignoring checked-in site/public/ brand assets', () => {
		const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
		const lines = gitignore
			.split(/\r\n|\r|\n/)
			.map((line) => line.trim())
			.filter((line) => line.length > 0 && !line.startsWith('#'));

		expect(lines).toContain('dist/');
		expect(lines).toContain('dist-site/');
		expect(lines).toContain('site/public/llms.txt');
		expect(lines).toContain('site/public/llms-full.txt');

		expect(lines).not.toContain('site/public/');
		expect(lines).not.toContain('site/public');
		expect(lines).not.toContain('site/public/*');

		const checkedInAssets = [
			'favicon.ico',
			'favicon.svg',
			'icon-192.png',
			'icon-512.png',
			'apple-touch-icon.png',
			'social-card.png',
			'site.webmanifest',
		];
		for (const asset of checkedInAssets) {
			expect(lines).not.toContain(asset);
			expect(lines).not.toContain(`site/public/${asset}`);
		}
	});
});

describe('6. Repository-wide browser import boundary & package/Vite invariants', () => {
	test('every .ts file under site/ (excluding site/tests/) imports zero Node built-ins or Node-only src/ entrypoints', () => {
		const testsDir = path.join(SITE_DIR, 'tests');
		const tsFiles = collectTsFiles(SITE_DIR, testsDir);
		const relFiles = tsFiles.map((f) => path.relative(SITE_DIR, f).replace(/\\/g, '/'));

		const requiredCoreFiles = [
			'home.ts',
			'documentation.ts',
			'showcase.ts',
			'benchmarks.ts',
			'components/chrome.ts',
			'utils/browser-link.ts',
			'utils/wrap-output.ts',
			'utils/markdown.ts',
			'utils/highlight.ts',
			'utils/docs-structure.ts',
			'benchmarks/scenarios.ts',
			'benchmarks/runners.ts',
			'benchmarks/fixtures/large-generator.ts',
			'examples/categories/composition-examples.ts',
			'examples/categories/conditional-examples.ts',
			'examples/categories/output-examples.ts',
			'examples/categories/diagnostics-examples.ts',
		];
		for (const coreFile of requiredCoreFiles) {
			expect(relFiles).toContain(coreFile);
		}

		const forbiddenNodeBuiltins = new Set([
			'fs',
			'path',
			'os',
			'child_process',
			'crypto',
			'http',
			'https',
			'url',
			'vm',
		]);
		const forbiddenSrcPattern =
			/(?:^|\/)src\/(?:index|advanced|compile|tools\/link|tools\/generate-output)(?:\.[a-z]+)?$/i;

		for (const filePath of tsFiles) {
			const source = fs.readFileSync(filePath, 'utf8');
			const specifiers = extractModuleSpecifiers(filePath, source);
			const relPath = path.relative(REPO_ROOT, filePath).replace(/\\/g, '/');

			for (const spec of specifiers) {
				const isNodeBuiltin =
					spec.startsWith('node:') || forbiddenNodeBuiltins.has(spec);
				const isForbiddenSrc = forbiddenSrcPattern.test(spec);
				expect({ file: relPath, specifier: spec, isNodeBuiltin, isForbiddenSrc }).toEqual({
					file: relPath,
					specifier: spec,
					isNodeBuiltin: false,
					isForbiddenSrc: false,
				});
			}
		}
	});

	test('package.json preserves library fields, dist-site isolation, website scripts, and zero SPA frameworks', () => {
		const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
			version: string;
			main: string;
			types: string;
			bin: Record<string, string>;
			files: string[];
			scripts: Record<string, string>;
			dependencies?: Record<string, string>;
			devDependencies?: Record<string, string>;
		};

		expect(pkg.version).toBe('1.1.0');
		expect(pkg.main).toBe('./dist/index.js');
		expect(pkg.types).toBe('./dist/index.d.ts');
		expect(pkg.bin['wgsl-plus']).toBe('./dist/cli.js');
		expect(pkg.files).toEqual(['dist', 'LICENSE', 'readme.md']);
		expect(pkg.scripts.site).toBe('vite');
		expect(pkg.scripts['site:build']).toBe('node scripts/generate-llms-txt.js && vite build');

		const allDepNames = new Set<string>([
			...Object.keys(pkg.dependencies ?? {}),
			...Object.keys(pkg.devDependencies ?? {}),
		]);
		const forbiddenFrameworks = [
			'react',
			'react-dom',
			'vue',
			'svelte',
			'next',
			'astro',
			'@angular/core',
			'solid-js',
		];
		for (const fw of forbiddenFrameworks) {
			expect(allDepNames.has(fw)).toBe(false);
		}
	});

	test('vite.config.ts configures site root, relative base, dist-site output, .nojekyll, 4 entrypoints, and browser-safe alias', () => {
		const viteConfig = fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8');

		expect(viteConfig).toMatch(/root\s*:\s*['"]site['"]/);
		expect(viteConfig).toMatch(/base\s*:\s*['"]\.\/['"]/);
		expect(viteConfig).toMatch(/outDir\s*:\s*['"]\.\.\/dist-site['"]/);
		expect(viteConfig).toContain('.nojekyll');
		expect(viteConfig).toContain('site/index.html');
		expect(viteConfig).toContain('site/documentation.html');
		expect(viteConfig).toContain('site/showcase.html');
		expect(viteConfig).toContain('site/benchmarks.html');
		expect(viteConfig).toContain("'wgsl-plus-preprocess'");
		expect(viteConfig).toContain('src/tools/preprocessing/preprocess-wgsl.ts');
	});
});

describe('7. GitHub Actions workflow (.github/workflows/site.yml)', () => {
	test('matches §6.5 triggers, permissions, test-and-build, master-only gh-pages deploy, and zero npm publish', () => {
		const workflowPath = path.join(REPO_ROOT, '.github', 'workflows', 'site.yml');
		expect(fs.existsSync(workflowPath)).toBe(true);
		const yaml = fs.readFileSync(workflowPath, 'utf8');

		expect(yaml).toMatch(/^name:\s*Site\b/m);
		expect(yaml).toMatch(/push:\s*\r?\n\s+branches:\s*\[\s*master\s*\]/);
		expect(yaml).toMatch(/pull_request:\s*\r?\n\s+branches:\s*\[\s*master\s*\]/);
		expect(yaml).toMatch(/workflow_dispatch:/);

		const jobsIndex = yaml.indexOf('\njobs:');
		expect(jobsIndex).toBeGreaterThan(-1);
		const topSection = yaml.slice(0, jobsIndex);
		expect(topSection).toMatch(/permissions:\s*\r?\n\s+contents:\s*read/);

		const deployIndex = yaml.indexOf('\n  deploy:');
		expect(deployIndex).toBeGreaterThan(jobsIndex);
		const testAndBuildSection = yaml.slice(jobsIndex, deployIndex);
		const deploySection = yaml.slice(deployIndex);

		// test-and-build job
		expect(testAndBuildSection).toContain('test-and-build:');
		expect(testAndBuildSection).toContain('runs-on: ubuntu-latest');
		expect(testAndBuildSection).toContain('uses: actions/checkout@v4');
		expect(testAndBuildSection).toContain('uses: actions/setup-node@v4');
		expect(testAndBuildSection).toContain("node-version: '20'");
		expect(testAndBuildSection).toContain('cache: npm');
		expect(testAndBuildSection).toContain('run: npm ci');
		expect(testAndBuildSection).toContain('run: npm test');
		expect(testAndBuildSection).toContain('run: npm run build');
		expect(testAndBuildSection).toContain('run: npm run site:build');
		expect(testAndBuildSection).toContain('run: touch dist-site/.nojekyll');
		expect(testAndBuildSection).toContain('uses: actions/upload-artifact@v4');
		expect(testAndBuildSection).toContain(
			"if: github.ref == 'refs/heads/master' && github.event_name == 'push'",
		);
		expect(testAndBuildSection).toContain('name: site');
		expect(testAndBuildSection).toContain('path: dist-site');

		// deploy job
		expect(deploySection).toContain('needs: test-and-build');
		expect(deploySection).toContain(
			"if: github.ref == 'refs/heads/master' && github.event_name == 'push'",
		);
		expect(deploySection).toContain('runs-on: ubuntu-latest');
		expect(deploySection).toMatch(/permissions:\s*\r?\n\s+contents:\s*write/);
		expect(deploySection).toContain('uses: actions/download-artifact@v4');
		expect(deploySection).toContain('name: site');
		expect(deploySection).toContain('path: dist-site');
		expect(deploySection).toContain('uses: JamesIves/github-pages-deploy-action@v4');
		expect(deploySection).toContain('folder: dist-site');
		expect(deploySection).toContain('branch: gh-pages');

		// Strictly no npm publish
		expect(yaml).not.toMatch(/npm\s+publish/i);
		expect(yaml).not.toContain('NPM_TOKEN');
		expect(yaml).not.toContain('registry-url');
	});
});
