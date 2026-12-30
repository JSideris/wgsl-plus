import {
	escapeHtml,
	highlightCode,
	normalizeCodeLanguage,
} from '../utils/highlight';
import {
	renderMarkdown,
	rewriteMarkdownHref,
	slugifyHeading,
} from '../utils/markdown';
import {
	parseDocsStructure,
	renderDocsPager,
	renderDocsSidebar,
	resolveDocRoute,
} from '../utils/docs-structure';

const SAMPLE_STRUCTURE_MD = [
	'# Documentation Structure: wgsl-plus',
	'',
	'## Getting Started',
	'- `introduction.md`: Introduction',
	'- `installation.md`: Installation',
	'- `ai-agent-docs.md`: AI-Agent Docs / llms.txt',
	'',
	'## Language & Pipeline',
	'- `preprocessor-directives.md`: Preprocessor Directives',
	'- `include-linker.md`: Include Linker & Include-Once Guards',
	'- `multi-format-output.md`: Multi-Format Output',
	'- `transforms.md`: Minify, Prettify & Obfuscate',
	'- `error-line-mapping.md`: Error & Line Mapping',
	'',
	'## Reference',
	'- `cli-and-api.md`: CLI & Programmatic API Reference',
	'- `limitations.md`: Notes & Limitations',
].join('\n');

describe('Syntax highlighter (site/utils/highlight.ts)', () => {
	test('escapeHtml escapes &, <, >, ", and single quotes', () => {
		expect(escapeHtml(`<a href="x" title='y'>a & b</a>`)).toBe(
			'&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;a &amp; b&lt;/a&gt;',
		);
	});

	test('normalizeCodeLanguage maps supported aliases and defaults to plaintext', () => {
		expect(normalizeCodeLanguage('wgsl')).toBe('wgsl');
		expect(normalizeCodeLanguage('WGSL title="shader"')).toBe('wgsl');
		expect(normalizeCodeLanguage('ts')).toBe('ts');
		expect(normalizeCodeLanguage('typescript')).toBe('ts');
		expect(normalizeCodeLanguage('js')).toBe('js');
		expect(normalizeCodeLanguage('javascript')).toBe('js');
		expect(normalizeCodeLanguage('mjs')).toBe('js');
		expect(normalizeCodeLanguage('cjs')).toBe('js');
		expect(normalizeCodeLanguage('bash')).toBe('bash');
		expect(normalizeCodeLanguage('sh')).toBe('bash');
		expect(normalizeCodeLanguage('shell')).toBe('bash');
		expect(normalizeCodeLanguage('zsh')).toBe('bash');
		expect(normalizeCodeLanguage('json')).toBe('json');
		expect(normalizeCodeLanguage(undefined)).toBe('plaintext');
		expect(normalizeCodeLanguage('')).toBe('plaintext');
		expect(normalizeCodeLanguage('unknown-lang')).toBe('plaintext');
	});

	test('highlightCode tokenizes WGSL directives, attributes, nested comments, types, keywords, numbers, and preserves generics', () => {
		const wgsl = [
			'#include "common.wgsl"',
			'#define MAX_LIGHTS 4u',
			'/* outer /* nested */ comment */',
			'// line comment',
			'@vertex',
			'fn vs_main(@location(0) pos: vec3<f32>, idx: vec4<u32>) -> array<vec2<f32>> {',
			'  let x: f32 = 0x10u;',
			'  return pos;',
			'}',
		].join('\n');

		const html = highlightCode(wgsl, 'wgsl');
		expect(html).toContain('<span class="tok-directive">#include</span>');
		expect(html).toContain('<span class="tok-string">&quot;common.wgsl&quot;</span>');
		expect(html).toContain('<span class="tok-directive">#define</span>');
		expect(html).toContain('<span class="tok-number">4u</span>');
		expect(html).toContain(
			'<span class="tok-comment">/* outer /* nested */ comment */</span>',
		);
		expect(html).toContain('<span class="tok-comment">// line comment</span>');
		expect(html).toContain('<span class="tok-attr">@vertex</span>');
		expect(html).toContain('<span class="tok-attr">@location</span>');
		expect(html).toContain('<span class="tok-keyword">fn</span>');
		expect(html).toContain(
			'<span class="tok-type">vec3</span>&lt;<span class="tok-type">f32</span>&gt;',
		);
		expect(html).toContain(
			'<span class="tok-type">vec4</span>&lt;<span class="tok-type">u32</span>&gt;',
		);
		expect(html).toContain(
			'<span class="tok-type">array</span>&lt;<span class="tok-type">vec2</span>&lt;<span class="tok-type">f32</span>&gt;&gt;',
		);
		expect(html).toContain('<span class="tok-number">0x10u</span>');
	});

	test('highlightCode tokenizes TypeScript/JavaScript, Bash, JSON, and escapes XSS payloads', () => {
		const ts = `import { compile } from 'wgsl-plus';\nconst opts: CompileOptions = { input: 'a.wgsl' }; // ok`;
		const tsHtml = highlightCode(ts, 'typescript');
		expect(tsHtml).toContain('<span class="tok-keyword">import</span>');
		expect(tsHtml).toContain('<span class="tok-string">&#39;wgsl-plus&#39;</span>');
		expect(tsHtml).toContain('<span class="tok-type">CompileOptions</span>');
		expect(tsHtml).toContain('<span class="tok-comment">// ok</span>');

		const bash = `npx wgsl-plus main.wgsl -o out.js --export-type esm # compile`;
		const bashHtml = highlightCode(bash, 'sh');
		expect(bashHtml).toContain('<span class="tok-keyword">npx</span>');
		expect(bashHtml).toContain('<span class="tok-keyword">wgsl-plus</span>');
		expect(bashHtml).toContain('<span class="tok-flag">-o</span>');
		expect(bashHtml).toContain('<span class="tok-flag">--export-type</span>');
		expect(bashHtml).toContain('<span class="tok-comment"># compile</span>');

		const json = `{"minify": true, "count": 42}`;
		const jsonHtml = highlightCode(json, 'json');
		expect(jsonHtml).toContain('<span class="tok-string">&quot;minify&quot;</span>');
		expect(jsonHtml).toContain('<span class="tok-keyword">true</span>');
		expect(jsonHtml).toContain('<span class="tok-number">42</span>');

		const xss = `<script>alert("xss")</script>`;
		const plainHtml = highlightCode(xss, 'plaintext');
		expect(plainHtml).not.toContain('<script>');
		expect(plainHtml).toContain('&lt;script&gt;');
		expect(highlightCode(xss, 'wgsl')).not.toContain('<script>');
	});
});

describe('Markdown renderer (site/utils/markdown.ts)', () => {
	test('slugifyHeading produces deterministic slugs and renderMarkdown deduplicates repeated headings', () => {
		expect(slugifyHeading('CLI & Programmatic API Reference')).toBe(
			'cli-programmatic-api-reference',
		);
		expect(slugifyHeading('`WgslPlusError` [Details](error-line-mapping.md)')).toBe(
			'wgslpluserror-details',
		);

		const html = renderMarkdown(['# Overview', '## Examples', '## Examples', '### Examples'].join('\n'));
		expect(html).toContain('<h1 id="overview">Overview</h1>');
		expect(html).toContain('<h2 id="examples">Examples</h2>');
		expect(html).toContain('<h2 id="examples-2">Examples</h2>');
		expect(html).toContain('<h3 id="examples-3">Examples</h3>');
	});

	test('renders paragraphs, horizontal rules, and nested unordered/ordered lists', () => {
		const md = [
			'Intro paragraph.',
			'',
			'---',
			'',
			'- Top item',
			'  - Nested bullet',
			'- Second item',
			'',
			'2. Start at two',
			'3. Third item',
			'   1. Sub step',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).toContain('<p>Intro paragraph.</p>');
		expect(html).toContain('<hr />');
		expect(html).toContain('<ul><li>Top item<ul><li>Nested bullet</li></ul></li><li>Second item</li></ul>');
		expect(html).toContain('<ol start="2"><li>Start at two</li><li>Third item<ol><li>Sub step</li></ol></li></ol>');
	});

	test('renders GFM pipe tables including pipes inside inline code spans and escaped pipes', () => {
		const md = [
			'| Option | Type | Example |',
			'| :--- | :---: | ---: |',
			'| `format` | `\'wgsl\' | \'js\' | \'ts\'` | `a || b` |',
			'| `pipe` | a \\| b | `vec3<f32>` |',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).toContain('<table><thead><tr>');
		expect(html).toContain('<th style="text-align:left">Option</th>');
		expect(html).toContain('<th style="text-align:center">Type</th>');
		expect(html).toContain('<th style="text-align:right">Example</th>');
		expect(html).toContain(
			'<code>&#39;wgsl&#39; | &#39;js&#39; | &#39;ts&#39;</code>',
		);
		expect(html).toContain('<code>a || b</code>');
		expect(html).toContain('a | b');
		expect(html).toContain('<code>vec3&lt;f32&gt;</code>');
	});

	test('renders plain blockquotes and note/tip/important/warning/caution callouts', () => {
		const md = [
			'> Plain quote text.',
			'',
			'> [!NOTE]',
			'> Note body.',
			'',
			'> [!TIP]',
			'> Tip body.',
			'',
			'> [!IMPORTANT]',
			'> Important body.',
			'',
			'> [!WARNING]',
			'> Warning body.',
			'',
			'> [!CAUTION]',
			'> Caution body.',
			'',
			'> **Note:** Inline note.',
			'',
			'> **Warning:** Inline warning.',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).toContain('<blockquote><p>Plain quote text.</p></blockquote>');
		expect(html).toContain(
			'<blockquote class="callout callout-note"><p class="callout-title">Note</p><p>Note body.</p></blockquote>',
		);
		expect(html).toContain(
			'<blockquote class="callout callout-note"><p class="callout-title">Tip</p><p>Tip body.</p></blockquote>',
		);
		expect(html).toContain(
			'<blockquote class="callout callout-note"><p class="callout-title">Important</p><p>Important body.</p></blockquote>',
		);
		expect(html).toContain(
			'<blockquote class="callout callout-warning"><p class="callout-title">Warning</p><p>Warning body.</p></blockquote>',
		);
		expect(html).toContain(
			'<blockquote class="callout callout-danger"><p class="callout-title">Caution</p><p>Caution body.</p></blockquote>',
		);
		expect(html).toContain(
			'<blockquote class="callout callout-note"><p class="callout-title">Note</p><p>Inline note.</p></blockquote>',
		);
		expect(html).toContain(
			'<blockquote class="callout callout-warning"><p class="callout-title">Warning</p><p>Inline warning.</p></blockquote>',
		);
	});

	test('handles inline code (single/multi-backtick and inside links), emphasis, and preserves snake_case identifiers', () => {
		const md = [
			'Read [`llms.txt`](llms.txt) and `` `backticks` ``.',
			'Identifiers: SHADOW_QUALITY, MAX_LIGHTS, vs_main, shared_helper, VARIANT_NORMAL_MAPPING.',
			'Formatting: **bold**, *italic*, _word italic_, ~~old~~.',
		].join('\n\n');

		const html = renderMarkdown(md);
		expect(html).toContain('<a href="llms.txt"><code>llms.txt</code></a>');
		expect(html).toContain('<code>`backticks`</code>');
		expect(html).toContain(
			'SHADOW_QUALITY, MAX_LIGHTS, vs_main, shared_helper, VARIANT_NORMAL_MAPPING.',
		);
		expect(html).not.toContain('<em>QUALITY');
		expect(html).not.toContain('<em>NORMAL');
		expect(html).toContain('<strong>bold</strong>');
		expect(html).toContain('<em>italic</em>');
		expect(html).toContain('<em>word italic</em>');
		expect(html).toContain('<del>old</del>');
	});

	test('renders fenced code blocks with backticks and tildes using highlightCode', () => {
		const md = [
			'```wgsl',
			'#define FOO 1',
			'fn main() -> vec3<f32> { return vec3<f32>(0.0); }',
			'```',
			'',
			'~~~bash',
			'npm install -g wgsl-plus',
			'~~~',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).toContain('<pre class="code-block" data-lang="wgsl"><code class="language-wgsl">');
		expect(html).toContain('<span class="tok-directive">#define</span>');
		expect(html).toContain('<span class="tok-type">vec3</span>&lt;<span class="tok-type">f32</span>&gt;');
		expect(html).toContain('<pre class="code-block" data-lang="bash"><code class="language-bash">');
		expect(html).toContain('<span class="tok-flag">-g</span>');
	});

	test('neutralizes raw HTML XSS payloads and unsafe link schemes across all contexts', () => {
		const md = [
			'# Heading <script>alert(1)</script>',
			'',
			'Para <img src=x onerror=alert(1)> and <svg onload=alert(1)> and <iframe src="x"></iframe>.',
			'',
			'- List <script>bad()</script>',
			'',
			'> Quote <img src=x onerror=alert(2)>',
			'',
			'| Col |',
			'| --- |',
			'| <script>table()</script> |',
			'',
			'[js](javascript:alert(1)) [data](data:text/html,<script>x</script>) [vbs](VbScript:msgbox(1))',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).not.toContain('<script>');
		expect(html).not.toContain('<img ');
		expect(html).not.toContain('<svg ');
		expect(html).not.toContain('<iframe ');
		expect(html).not.toContain('href="javascript:');
		expect(html).not.toContain('href="data:');
		expect(html).not.toContain('href="VbScript:');
		expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(html).toContain('<span class="unsafe-link">js</span>');
		expect(html).toContain('<span class="unsafe-link">data</span>');
		expect(html).toContain('<span class="unsafe-link">vbs</span>');
	});

	test('preserves WGSL generics across prose, headings, lists, tables, inline code, and code fences', () => {
		const md = [
			'## Using vec3<f32>',
			'',
			'Use vec3<f32>, vec4<u32>, and array<vec2<f32>> in prose and `vec3<f32>`.',
			'',
			'- Item vec4<u32>',
			'',
			'| Type |',
			'| --- |',
			'| array<vec2<f32>> |',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).toContain('vec3&lt;f32&gt;');
		expect(html).toContain('vec4&lt;u32&gt;');
		expect(html).toContain('array&lt;vec2&lt;f32&gt;&gt;');
	});

	test('rewriteMarkdownHref handles relative .md, excluded spec/traversal, non-.md relative, and external URLs', () => {
		expect(rewriteMarkdownHref('installation.md')).toEqual({
			href: '#installation',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('./cli-and-api.md')).toEqual({
			href: '#cli-and-api',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('error-line-mapping.md#wgslpluserror')).toEqual({
			href: '#error-line-mapping/wgslpluserror',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('roadmap/website-spec.md').safe).toBe(false);
		expect(rewriteMarkdownHref('../secret.md').safe).toBe(false);
		expect(rewriteMarkdownHref('/absolute.md').safe).toBe(false);
		expect(rewriteMarkdownHref('showcase.html')).toEqual({
			href: 'showcase.html',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('llms.txt')).toEqual({
			href: 'llms.txt',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('#local-anchor')).toEqual({
			href: '#local-anchor',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('https://github.com/JSideris/wgsl-plus')).toEqual({
			href: 'https://github.com/JSideris/wgsl-plus',
			external: true,
			safe: true,
		});

		const linkHtml = renderMarkdown(
			'[Install](installation.md) [Demo](showcase.html) [GitHub](https://github.com/JSideris/wgsl-plus)',
		);
		expect(linkHtml).toContain('<a href="#installation">Install</a>');
		expect(linkHtml).toContain('<a href="showcase.html">Demo</a>');
		expect(linkHtml).not.toContain('href="showcase.html" target="_blank"');
		expect(linkHtml).toContain(
			'<a href="https://github.com/JSideris/wgsl-plus" target="_blank" rel="noopener noreferrer">GitHub</a>',
		);
	});
});

describe('Docs structure, sidebar, pager & hash router (site/utils/docs-structure.ts)', () => {
	test('parseDocsStructure parses the 3 sections and 10 pages, deduplicates, and excludes website-spec.md and traversal', () => {
		const injected = [
			SAMPLE_STRUCTURE_MD,
			'- `introduction.md`: Duplicate Intro',
			'',
			'## Internal Spec',
			'- `roadmap/website-spec.md`: Website Spec',
			'- `website-spec.md`: Root Spec',
			'- `../escape.md`: Escape',
			'- `/abs.md`: Absolute',
		].join('\n');

		const structure = parseDocsStructure(injected);
		expect(structure.title).toBe('Documentation Structure: wgsl-plus');
		expect(structure.sections).toHaveLength(3);
		expect(structure.sections.map((s) => s.title)).toEqual([
			'Getting Started',
			'Language & Pipeline',
			'Reference',
		]);
		expect(structure.entries).toHaveLength(10);
		expect(structure.entries[0]).toEqual({
			slug: 'introduction',
			file: 'introduction.md',
			title: 'Introduction',
			section: 'Getting Started',
		});
		expect(
			structure.entries.some((e) => e.file.includes('website-spec')),
		).toBe(false);
	});

	test('resolveDocRoute resolves empty hash, #slug, #slug.md, #./slug.md, #slug/anchor, and rejects unknown or website-spec', () => {
		const structure = parseDocsStructure(SAMPLE_STRUCTURE_MD);

		expect(resolveDocRoute('', structure)).toEqual({
			kind: 'page',
			entry: structure.entries[0],
		});
		expect(resolveDocRoute('#', structure)).toEqual({
			kind: 'page',
			entry: structure.entries[0],
		});
		expect(resolveDocRoute('#installation', structure)).toEqual({
			kind: 'page',
			entry: structure.entries[1],
		});
		expect(resolveDocRoute('#cli-and-api.md', structure)).toEqual({
			kind: 'page',
			entry: structure.entries[8],
		});
		expect(resolveDocRoute('#./transforms.md', structure)).toEqual({
			kind: 'page',
			entry: structure.entries[6],
		});
		expect(resolveDocRoute('#error-line-mapping/wgslpluserror', structure)).toEqual({
			kind: 'page',
			entry: structure.entries[7],
			anchor: 'wgslpluserror',
		});
		expect(resolveDocRoute('#does-not-exist', structure).kind).toBe('unknown');
		expect(resolveDocRoute('#roadmap/website-spec', structure).kind).toBe('unknown');
		expect(resolveDocRoute('#../secret', structure).kind).toBe('unknown');
	});

	test('renderDocsSidebar emits expected classes, relative # hrefs, escaped labels, and single active state', () => {
		const structure = parseDocsStructure([
			'# Docs',
			'## Section <A>',
			'- `introduction.md`: Intro & Overview',
			'- `installation.md`: Install',
		].join('\n'));

		const html = renderDocsSidebar(structure, 'installation');
		expect(html).toContain('<div class="docs-sidebar-group">');
		expect(html).toContain('<h2 class="docs-sidebar-heading">Section &lt;A&gt;</h2>');
		expect(html).toContain('<ul class="docs-sidebar-list">');
		expect(html).toContain(
			'<a class="docs-sidebar-link" href="#introduction">Intro &amp; Overview</a>',
		);
		expect(html).toContain(
			'<a class="docs-sidebar-link is-active" href="#installation" aria-current="page">Install</a>',
		);
		expect(html.match(/aria-current="page"/g) ?? []).toHaveLength(1);
		expect(html).not.toContain('href="/');
	});

	test('renderDocsPager emits relative prev/next links for first, middle, last, and empty string for unknown', () => {
		const structure = parseDocsStructure(SAMPLE_STRUCTURE_MD);

		const first = renderDocsPager(structure, 'introduction');
		expect(first).not.toContain('docs-pager-prev');
		expect(first).toContain('docs-pager-next');
		expect(first).toContain('href="#installation"');

		const middle = renderDocsPager(structure, 'installation');
		expect(middle).toContain('docs-pager-prev');
		expect(middle).toContain('href="#introduction"');
		expect(middle).toContain('docs-pager-next');
		expect(middle).toContain('href="#ai-agent-docs"');

		const last = renderDocsPager(structure, 'limitations');
		expect(last).toContain('docs-pager-prev');
		expect(last).toContain('href="#cli-and-api"');
		expect(last).not.toContain('docs-pager-next');

		expect(renderDocsPager(structure, 'nonexistent')).toBe('');
	});
});
