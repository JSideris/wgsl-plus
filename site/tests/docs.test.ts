import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { advanced, compile, WgslPlusError } from '../../src/index';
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

	test('renders fenced code blocks with backticks and tildes using highlightCode across wgsl, ts, js, and bash', () => {
		const md = [
			'```wgsl',
			'// header comment',
			'#define FOO 1',
			'@fragment',
			'fn main() -> vec3<f32> { return vec3<f32>(0.0); }',
			'```',
			'',
			'```typescript',
			'import { compile } from \'wgsl-plus\';',
			'const opts: CompileOptions = { input: "a.wgsl" }; // config',
			'```',
			'',
			'```javascript',
			'const count = 42;',
			'export default "shader";',
			'```',
			'',
			'~~~sh',
			'npm install -g wgsl-plus # global',
			'~~~',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).toContain('<pre class="code-block" data-lang="wgsl"><code class="language-wgsl">');
		expect(html).toContain('<span class="tok-comment">// header comment</span>');
		expect(html).toContain('<span class="tok-directive">#define</span>');
		expect(html).toContain('<span class="tok-attr">@fragment</span>');
		expect(html).toContain('<span class="tok-keyword">fn</span>');
		expect(html).toContain('<span class="tok-type">vec3</span>&lt;<span class="tok-type">f32</span>&gt;');
		expect(html).toContain('<span class="tok-number">0.0</span>');

		expect(html).toContain('<pre class="code-block" data-lang="ts"><code class="language-ts">');
		expect(html).toContain('<span class="tok-keyword">import</span>');
		expect(html).toContain('<span class="tok-type">CompileOptions</span>');
		expect(html).toContain('<span class="tok-string">&quot;a.wgsl&quot;</span>');
		expect(html).toContain('<span class="tok-comment">// config</span>');

		expect(html).toContain('<pre class="code-block" data-lang="js"><code class="language-js">');
		expect(html).toContain('<span class="tok-number">42</span>');
		expect(html).toContain('<span class="tok-string">&quot;shader&quot;</span>');

		expect(html).toContain('<pre class="code-block" data-lang="bash"><code class="language-bash">');
		expect(html).toContain('<span class="tok-flag">-g</span>');
		expect(html).toContain('<span class="tok-comment"># global</span>');
	});

	test('neutralizes raw HTML XSS payloads and unsafe link schemes across all contexts including code fences', () => {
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
			'```wgsl',
			'// <script>fenceWgsl()</script> <img src=x onerror=alert(3)>',
			'```',
			'',
			'```plaintext',
			'<svg onload=alert(4)><iframe src="bad"></iframe>',
			'```',
			'',
			'[js](javascript:alert(1)) [obf](  Java\tScript:alert(1)) [data](data:text/html,<script>x</script>) [vbs](VbScript:msgbox(1))',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).not.toContain('<script>');
		expect(html).not.toContain('<img ');
		expect(html).not.toContain('<svg ');
		expect(html).not.toContain('<iframe ');
		expect(html).not.toContain('href="javascript:');
		expect(html).not.toContain('href="data:');
		expect(html).not.toContain('href="VbScript:');
		expect(html).not.toContain('Java\tScript:');
		expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(html).toContain('&lt;script&gt;fenceWgsl()&lt;/script&gt;');
		expect(html).toContain('&lt;svg onload=alert(4)&gt;');
		expect(html).toContain('<span class="unsafe-link">js</span>');
		expect(html).toContain('<span class="unsafe-link">obf</span>');
		expect(html).toContain('<span class="unsafe-link">data</span>');
		expect(html).toContain('<span class="unsafe-link">vbs</span>');
		expect(rewriteMarkdownHref('  Java\tScript:alert(1)').safe).toBe(false);
	});

	test('preserves WGSL generics across prose, headings, lists, blockquotes, tables, inline code, and code fences', () => {
		const md = [
			'## Using vec3<f32>',
			'',
			'Use vec3<f32>, vec4<u32>, and array<vec2<f32>> in prose and `vec3<f32>`.',
			'',
			'- Item vec4<u32>',
			'',
			'> Quote with vec3<f32> and array<vec2<f32>>.',
			'',
			'| Type |',
			'| --- |',
			'| array<vec2<f32>> |',
			'',
			'```wgsl',
			'fn sample(p: vec3<f32>, q: vec4<u32>) -> array<vec2<f32>> {}',
			'```',
		].join('\n');

		const html = renderMarkdown(md);
		expect(html).toContain('vec3&lt;f32&gt;');
		expect(html).toContain('vec4&lt;u32&gt;');
		expect(html).toContain('array&lt;vec2&lt;f32&gt;&gt;');
		expect(html).toContain('<blockquote><p>Quote with vec3&lt;f32&gt; and array&lt;vec2&lt;f32&gt;&gt;.</p></blockquote>');
		expect(html).toContain('<span class="tok-type">array</span>&lt;<span class="tok-type">vec2</span>&lt;<span class="tok-type">f32</span>&gt;&gt;');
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
		expect(rewriteMarkdownHref('./error-line-mapping.md#wgslpluserror')).toEqual({
			href: '#error-line-mapping/wgslpluserror',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('roadmap/website-spec.md').safe).toBe(false);
		expect(rewriteMarkdownHref('website-spec.md').safe).toBe(false);
		expect(rewriteMarkdownHref('../secret.md').safe).toBe(false);
		expect(rewriteMarkdownHref('/absolute.md').safe).toBe(false);
		expect(rewriteMarkdownHref('showcase.html')).toEqual({
			href: 'showcase.html',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('showcase.html#diamond-include-once')).toEqual({
			href: 'showcase.html#diamond-include-once',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('benchmarks.html')).toEqual({
			href: 'benchmarks.html',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('index.html')).toEqual({
			href: 'index.html',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('llms.txt')).toEqual({
			href: 'llms.txt',
			external: false,
			safe: true,
		});
		expect(rewriteMarkdownHref('llms-full.txt')).toEqual({
			href: 'llms-full.txt',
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
		expect(rewriteMarkdownHref('http://example.com/docs')).toEqual({
			href: 'http://example.com/docs',
			external: true,
			safe: true,
		});

		const linkHtml = renderMarkdown(
			'[Install](installation.md) [Demo](showcase.html#diamond-include-once) [LLMs](llms-full.txt) [GitHub](https://github.com/JSideris/wgsl-plus)',
		);
		expect(linkHtml).toContain('<a href="#installation">Install</a>');
		expect(linkHtml).toContain('<a href="showcase.html#diamond-include-once">Demo</a>');
		expect(linkHtml).toContain('<a href="llms-full.txt">LLMs</a>');
		expect(linkHtml).not.toContain('href="showcase.html#diamond-include-once" target="_blank"');
		expect(linkHtml).not.toContain('href="llms-full.txt" target="_blank"');
		expect(linkHtml).toContain(
			'<a href="https://github.com/JSideris/wgsl-plus" target="_blank" rel="noopener noreferrer">GitHub</a>',
		);

		const noRewriteHtml = renderMarkdown('[Install](installation.md)', {
			rewriteMdLinks: false,
		});
		expect(noRewriteHtml).toContain('<a href="installation.md">Install</a>');
		expect(noRewriteHtml).not.toContain('href="#installation"');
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

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DOCS_DIR = path.join(REPO_ROOT, 'docs');
const SITE_DIR = path.join(REPO_ROOT, 'site');
const PACKAGE_VERSION = (
	JSON.parse(
		fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf-8'),
	) as { version: string }
).version;

const PHASE2_DOCS = [
	'introduction.md',
	'installation.md',
	'ai-agent-docs.md',
	'preprocessor-directives.md',
	'include-linker.md',
] as const;

const CANONICAL_DOC_FILES = new Set<string>([
	'introduction.md',
	'installation.md',
	'ai-agent-docs.md',
	'preprocessor-directives.md',
	'include-linker.md',
	'multi-format-output.md',
	'transforms.md',
	'error-line-mapping.md',
	'cli-and-api.md',
	'limitations.md',
]);

function stripFencedCodeBlocks(markdown: string): string {
	const lines = markdown.split(/\r?\n/);
	const out: string[] = [];
	let inFence = false;
	let fenceChar = '';

	for (const line of lines) {
		const trimmed = line.trim();
		if (!inFence) {
			const openMatch = trimmed.match(/^(`{3,}|~{3,})/);
			if (openMatch) {
				inFence = true;
				fenceChar = openMatch[1][0];
				continue;
			}
			out.push(line);
		} else if (trimmed.startsWith(fenceChar.repeat(3))) {
			inFence = false;
			fenceChar = '';
		}
	}

	return out.join('\n');
}

function extractMarkdownLinks(markdown: string): string[] {
	const prose = stripFencedCodeBlocks(markdown);
	const hrefs: string[] = [];
	const linkRegex = /\[[^\]]+\]\(([^)]+)\)/g;
	let match: RegExpExecArray | null;
	while ((match = linkRegex.exec(prose)) !== null) {
		hrefs.push(match[1].trim());
	}
	return hrefs;
}

function countOccurrences(haystack: string, needle: string): number {
	let count = 0;
	let index = 0;
	while (true) {
		const found = haystack.indexOf(needle, index);
		if (found === -1) {
			return count;
		}
		count += 1;
		index = found + needle.length;
	}
}

describe('Phase 2 documentation pages (first 5 docs)', () => {
	test('all 5 docs exist, are non-empty, and render safely with preserved WGSL generics and snake_case identifiers', () => {
		for (const file of PHASE2_DOCS) {
			const filePath = path.join(DOCS_DIR, file);
			expect(fs.existsSync(filePath)).toBe(true);

			const content = fs.readFileSync(filePath, 'utf-8');
			expect(content.trim().length).toBeGreaterThan(0);

			const html = renderMarkdown(content);
			expect(html).toMatch(/<h1 id="[^"]+">/);
			expect(html).not.toContain('<script');
			expect(html).not.toContain('<span class="unsafe-link">');
			expect(html).not.toContain('<em>QUALITY');
			expect(html).not.toContain('<em>LIGHTS');
			expect(html).not.toContain('<em>NORMAL');
			expect(html).not.toContain('<em>main');
			expect(html).not.toContain('<em>helper');
		}

		const introHtml = renderMarkdown(
			fs.readFileSync(path.join(DOCS_DIR, 'introduction.md'), 'utf-8'),
		);
		expect(introHtml).toContain(
			'<span class="tok-type">vec4</span>&lt;<span class="tok-type">f32</span>&gt;',
		);
		expect(introHtml).toContain(
			'<span class="tok-type">vec3</span>&lt;<span class="tok-type">f32</span>&gt;',
		);

		const prepHtml = renderMarkdown(
			fs.readFileSync(path.join(DOCS_DIR, 'preprocessor-directives.md'), 'utf-8'),
		);
		expect(prepHtml).toContain(
			'<span class="tok-type">vec3</span>&lt;<span class="tok-type">f32</span>&gt;',
		);
		expect(prepHtml).toContain(
			'<span class="tok-type">vec4</span>&lt;<span class="tok-type">u32</span>&gt;',
		);

		const linkerHtml = renderMarkdown(
			fs.readFileSync(path.join(DOCS_DIR, 'include-linker.md'), 'utf-8'),
		);
		expect(linkerHtml).toContain(
			'<span class="tok-type">vec4</span>&lt;<span class="tok-type">f32</span>&gt;',
		);
	});

	test('enforces relative internal links, valid canonical .md targets, and zero website-spec.md references', () => {
		for (const file of PHASE2_DOCS) {
			const content = fs.readFileSync(path.join(DOCS_DIR, file), 'utf-8');
			expect(content.toLowerCase()).not.toContain('website-spec.md');

			const hrefs = extractMarkdownLinks(content);
			expect(hrefs.length).toBeGreaterThan(0);

			for (const href of hrefs) {
				const rewritten = rewriteMarkdownHref(href);
				expect({ file, href, safe: rewritten.safe }).toEqual({
					file,
					href,
					safe: true,
				});

				if (rewritten.external) {
					continue;
				}

				expect({ file, href, startsWithSlash: href.startsWith('/') }).toEqual({
					file,
					href,
					startsWithSlash: false,
				});
				expect(rewritten.href.startsWith('/')).toBe(false);

				const [rawTarget] = href.split('#');
				const normalizedTarget = rawTarget.replace(/^\.\//, '');
				if (normalizedTarget.endsWith('.md')) {
					expect(CANONICAL_DOC_FILES.has(normalizedTarget)).toBe(true);
					expect(rewritten.href.startsWith('#')).toBe(true);
				}
			}
		}
	});

	test('verifies factual coverage across all 5 Phase 2 docs', () => {
		const intro = fs.readFileSync(path.join(DOCS_DIR, 'introduction.md'), 'utf-8');
		expect(intro).toContain(PACKAGE_VERSION);
		expect(intro).toContain('linkWithOrigins');
		expect(intro).toContain('preprocessWgslWithOrigins');
		expect(intro).toContain('generateOutput');
		expect(intro).toContain('(installation.md)');
		expect(intro).toContain('(preprocessor-directives.md)');
		expect(intro).toContain('(cli-and-api.md)');
		expect(intro).toContain('(showcase.html)');

		const install = fs.readFileSync(path.join(DOCS_DIR, 'installation.md'), 'utf-8');
		expect(install).toContain(PACKAGE_VERSION);
		expect(install).toContain('npm install -g wgsl-plus');
		expect(install).toContain('npx wgsl-plus');
		expect(install).toContain('npm install wgsl-plus');
		expect(install).toContain('Node.js');
		expect(install).toContain('`fs`');
		expect(install).toContain('`path`');
		expect(install).toContain('npm run build');
		expect(install).toContain('npm link');
		expect(install).toContain('npm test');
		expect(install).toContain('wgsl-plus --help');

		const aiDocs = fs.readFileSync(path.join(DOCS_DIR, 'ai-agent-docs.md'), 'utf-8');
		expect(aiDocs).toContain('(llms.txt)');
		expect(aiDocs).toContain('(llms-full.txt)');
		expect(aiDocs).toContain('https://jsideris.github.io/wgsl-plus/llms.txt');
		expect(aiDocs).toContain('https://jsideris.github.io/wgsl-plus/llms-full.txt');
		expect(aiDocs).toContain('(index.html)');
		expect(aiDocs).toContain('(documentation.html)');
		expect(aiDocs).toContain('(showcase.html)');
		expect(aiDocs).toContain('(benchmarks.html)');
		const aiDocsHtml = renderMarkdown(aiDocs);
		expect(aiDocsHtml).toContain('callout-warning');
		expect(aiDocsHtml).toContain('/llms.txt');

		const prep = fs.readFileSync(
			path.join(DOCS_DIR, 'preprocessor-directives.md'),
			'utf-8',
		);
		for (const directive of [
			'#include',
			'#define',
			'#undef',
			'#ifdef',
			'#ifndef',
			'#if',
			'#elif',
			'#else',
			'#endif',
			'#binding',
			'#entrypoint',
		]) {
			expect(prep).toContain(directive);
		}
		expect(prep).toContain('defined(');
		expect(prep).toContain('65536');
		expect(prep).toContain('#pragma');
		expect(prep).toContain('#error');
		expect(prep).toContain('Unknown directive: #pragma');
		expect(prep).toContain('Unknown directive: #error');
		const prepHtml = renderMarkdown(prep);
		expect(prepHtml).toContain('callout-warning');

		const linker = fs.readFileSync(path.join(DOCS_DIR, 'include-linker.md'), 'utf-8');
		expect(linker).toContain('#include');
		expect(linker).toContain('include-once');
		expect(linker).toContain('#if 0');
		expect(linker).toContain('Circular dependency detected');
		expect(linker).toContain('Linked file not found');
		expect(linker).toContain('collectLinkedSources');
		expect(linker).toContain('realpathSync');
		expect(linker).toMatch(/hard-link/i);
	});

	test('documented WGSL+ preprocessor examples match real advanced.preprocess output', () => {
		const shadowExample = [
			'#define SHADOW_QUALITY 2  // 0=off, 1=low, 2=high',
			'',
			'struct LightingConfig {',
			'  #if SHADOW_QUALITY > 0',
			'    shadowEnabled: bool,',
			'    #if SHADOW_QUALITY > 1',
			'      shadowResolution: f32,',
			'      shadowCascades: u32,',
			'    #endif',
			'  #endif',
			'  ambientIntensity: f32,',
			'};',
		].join('\n');
		const shadowOut = advanced.preprocess(shadowExample);
		expect(shadowOut).toContain('shadowEnabled: bool,');
		expect(shadowOut).toContain('shadowResolution: f32,');
		expect(shadowOut).toContain('shadowCascades: u32,');
		expect(shadowOut).toContain('ambientIntensity: f32,');

		const shadowLowOut = advanced.preprocess(
			shadowExample.replace('#define SHADOW_QUALITY 2', '#define SHADOW_QUALITY 1'),
		);
		expect(shadowLowOut).toContain('shadowEnabled: bool,');
		expect(shadowLowOut).toContain('ambientIntensity: f32,');
		expect(shadowLowOut).not.toContain('shadowResolution');
		expect(shadowLowOut).not.toContain('shadowCascades');

		const shadowOffOut = advanced.preprocess(
			shadowExample.replace('#define SHADOW_QUALITY 2', '#define SHADOW_QUALITY 0'),
		);
		expect(shadowOffOut).toContain('ambientIntensity: f32,');
		expect(shadowOffOut).not.toContain('shadowEnabled');
		expect(shadowOffOut).not.toContain('shadowResolution');
		expect(shadowOffOut).not.toContain('shadowCascades');

		expect(() => advanced.preprocess('#pragma once\nfn a() {}')).toThrow(
			WgslPlusError,
		);
		expect(() => advanced.preprocess('#pragma once\nfn a() {}')).toThrow(
			/Unknown directive: #pragma/,
		);
		expect(() => advanced.preprocess('#error boom\nfn a() {}')).toThrow(
			WgslPlusError,
		);
		expect(() => advanced.preprocess('#error boom\nfn a() {}')).toThrow(
			/Unknown directive: #error/,
		);
		expect(() =>
			advanced.preprocess('#if 0\n#pragma once\n#error boom\n#endif\nfn ok() {}'),
		).not.toThrow();
		expect(() => advanced.preprocess('#if "hello"\nfn a() {}\n#endif')).toThrow(
			WgslPlusError,
		);
		expect(() => advanced.preprocess('#if "hello"\nfn a() {}\n#endif')).toThrow(
			/string literals are not allowed/,
		);

		const mobileExample = [
			'#ifdef MOBILE',
			'  #define MAX_LIGHTS 4',
			'  #define WORKGROUP_SIZE 64',
			'#else',
			'  #define MAX_LIGHTS 16',
			'  #define WORKGROUP_SIZE 128',
			'#endif',
			'',
			'@compute @workgroup_size(WORKGROUP_SIZE)',
			'fn compute_lighting() {',
			'  let limit: u32 = MAX_LIGHTS;',
			'}',
		].join('\n');
		const desktopOut = advanced.preprocess(mobileExample);
		expect(desktopOut).toContain('@compute @workgroup_size(128)');
		expect(desktopOut).toContain('let limit: u32 = 16;');

		const mobileOut = advanced.preprocess(`#define MOBILE\n${mobileExample}`);
		expect(mobileOut).toContain('@compute @workgroup_size(64)');
		expect(mobileOut).toContain('let limit: u32 = 4;');

		const variantExample = [
			'#define VARIANT_NORMAL_MAPPING',
			'#define VARIANT_SKINNING',
			'',
			'struct VertexInput {',
			'  @location(0) position: vec3<f32>,',
			'  @location(1) normal: vec3<f32>,',
			'  #ifdef VARIANT_NORMAL_MAPPING',
			'    @location(2) tangent: vec4<f32>,',
			'    @location(3) texcoord: vec2<f32>,',
			'  #else',
			'    @location(2) texcoord: vec2<f32>,',
			'  #endif',
			'  #ifdef VARIANT_SKINNING',
			'    @location(4) joints: vec4<u32>,',
			'    @location(5) weights: vec4<f32>,',
			'  #endif',
			'};',
			'#entrypoint "vs_main"',
		].join('\n');
		const variantOut = advanced.preprocess(variantExample);
		expect(variantOut).toContain('@location(2) tangent: vec4<f32>,');
		expect(variantOut).toContain('@location(3) texcoord: vec2<f32>,');
		expect(variantOut).toContain('@location(4) joints: vec4<u32>,');
		expect(variantOut).toContain('@location(5) weights: vec4<f32>,');
		expect(variantOut).toContain('#entrypoint "vs_main"');

		const macroExample = [
			'#define WIDTH 800',
			'#define MAX(a, b) ((a) > (b) ? (a) : (b))',
			'#define FEATURE_A',
			'',
			'fn example(x: f32, y: f32) -> f32 {',
			'  let w: i32 = WIDTH;',
			'  let m: f32 = MAX(x, y);',
			'  #undef WIDTH',
			'  #if defined(FEATURE_A) && !defined(FEATURE_B)',
			'    return m + f32(w);',
			'  #endif',
			'  return m;',
			'}',
		].join('\n');
		const macroOut = advanced.preprocess(macroExample);
		expect(macroOut).toContain('let w: i32 = 800;');
		expect(macroOut).toContain('let m: f32 = ((x) > (y) ? (x) : (y));');
		expect(macroOut).toContain('return m + f32(w);');
	});

	test('documented diamond include-once example matches real advanced.link behavior', () => {
		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-docs-link-'));
		try {
			const writeFixture = (name: string, content: string): string => {
				const target = path.join(tempDir, name);
				fs.writeFileSync(target, content);
				return target;
			};

			writeFixture(
				'common.wgsl',
				'fn shared_helper(x: f32) -> f32 {\n  return x * 2.0;\n}\n',
			);
			writeFixture(
				'a.wgsl',
				'#include "common.wgsl"\nfn stage_a(x: f32) -> f32 {\n  return shared_helper(x) + 1.0;\n}\n',
			);
			writeFixture(
				'b.wgsl',
				'#include "common.wgsl"\nfn stage_b(x: f32) -> f32 {\n  return shared_helper(x) + 2.0;\n}\n',
			);
			const mainPath = writeFixture(
				'main.wgsl',
				'#include "a.wgsl"\n#include "b.wgsl"\n@fragment\nfn fs_main() -> @location(0) vec4<f32> {\n  let v = stage_a(1.0) + stage_b(1.0);\n  return vec4<f32>(v, 0.0, 0.0, 1.0);\n}\n',
			);

			const linked = advanced.link([mainPath]);
			expect(countOccurrences(linked, 'fn shared_helper')).toBe(1);
			expect(countOccurrences(linked, 'fn stage_a')).toBe(1);
			expect(countOccurrences(linked, 'fn stage_b')).toBe(1);
			expect(countOccurrences(linked, 'fn fs_main')).toBe(1);
			expect(linked).not.toContain('#include');
			expect(linked.indexOf('fn shared_helper')).toBeLessThan(
				linked.indexOf('fn stage_a'),
			);
			expect(linked.indexOf('fn stage_a')).toBeLessThan(
				linked.indexOf('fn stage_b'),
			);
			expect(linked.indexOf('fn stage_b')).toBeLessThan(
				linked.indexOf('fn fs_main'),
			);
		} finally {
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	});
});

function extractHeadingIds(html: string): Set<string> {
	const ids = new Set<string>();
	const regex = /<h[1-6]\s+id="([^"]+)"/g;
	let match: RegExpExecArray | null;
	while ((match = regex.exec(html)) !== null) {
		ids.add(match[1]);
	}
	return ids;
}

describe('Phase 3 documentation pages, docs/structure.md & llms.txt integration', () => {
	test('docs/structure.md parses into the exact 3 sections and 10 ordered entries and excludes website-spec.md', () => {
		const structurePath = path.join(DOCS_DIR, 'structure.md');
		expect(fs.existsSync(structurePath)).toBe(true);

		const raw = fs.readFileSync(structurePath, 'utf-8');
		expect(raw.toLowerCase()).not.toContain('website-spec.md');

		const structure = parseDocsStructure(raw);
		expect(structure.title).toBe('Documentation Structure: wgsl-plus');
		expect(structure.sections.map((s) => s.title)).toEqual([
			'Getting Started',
			'Language & Pipeline',
			'Reference',
		]);
		expect(structure.entries).toEqual([
			{
				slug: 'introduction',
				file: 'introduction.md',
				title: 'Introduction',
				section: 'Getting Started',
			},
			{
				slug: 'installation',
				file: 'installation.md',
				title: 'Installation',
				section: 'Getting Started',
			},
			{
				slug: 'ai-agent-docs',
				file: 'ai-agent-docs.md',
				title: 'AI-Agent Docs / llms.txt',
				section: 'Getting Started',
			},
			{
				slug: 'preprocessor-directives',
				file: 'preprocessor-directives.md',
				title: 'Preprocessor Directives',
				section: 'Language & Pipeline',
			},
			{
				slug: 'include-linker',
				file: 'include-linker.md',
				title: 'Include Linker & Include-Once Guards',
				section: 'Language & Pipeline',
			},
			{
				slug: 'multi-format-output',
				file: 'multi-format-output.md',
				title: 'Multi-Format Output',
				section: 'Language & Pipeline',
			},
			{
				slug: 'transforms',
				file: 'transforms.md',
				title: 'Minify, Prettify & Obfuscate',
				section: 'Language & Pipeline',
			},
			{
				slug: 'error-line-mapping',
				file: 'error-line-mapping.md',
				title: 'Error & Line Mapping',
				section: 'Language & Pipeline',
			},
			{
				slug: 'cli-and-api',
				file: 'cli-and-api.md',
				title: 'CLI & Programmatic API Reference',
				section: 'Reference',
			},
			{
				slug: 'limitations',
				file: 'limitations.md',
				title: 'Notes & Limitations',
				section: 'Reference',
			},
		]);
		expect(
			structure.entries.some((e) => e.file.includes('website-spec')),
		).toBe(false);
	});

	test('scripts/generate-llms-txt.js emits all 10 docs in structure.md order and excludes website-spec.md', () => {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const { generateLlmsTxt } = require('../../scripts/generate-llms-txt.js') as {
			generateLlmsTxt: (repoRoot?: string) => {
				llmsTxtPath: string;
				llmsFullTxtPath: string;
				docCount: number;
			};
		};

		const repoSpecPath = path.join(DOCS_DIR, 'roadmap', 'website-spec.md');
		expect(fs.existsSync(repoSpecPath)).toBe(true);
		const sentinelHeading = '# WGSL-Plus Project Website Specification';

		const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-llms-'));
		try {
			fs.copyFileSync(
				path.join(REPO_ROOT, 'package.json'),
				path.join(tempRoot, 'package.json'),
			);
			fs.cpSync(DOCS_DIR, path.join(tempRoot, 'docs'), { recursive: true });
			expect(
				fs.existsSync(path.join(tempRoot, 'docs', 'roadmap', 'website-spec.md')),
			).toBe(true);

			const result = generateLlmsTxt(tempRoot);
			expect(result.docCount).toBe(10);

			const llmsTxt = fs.readFileSync(result.llmsTxtPath, 'utf-8');
			const llmsFullTxt = fs.readFileSync(result.llmsFullTxtPath, 'utf-8');

			expect(llmsTxt).toContain(PACKAGE_VERSION);
			expect(llmsTxt).toContain('## Documentation Sections');
			expect(llmsTxt.toLowerCase()).not.toContain('website-spec');
			expect(llmsTxt).not.toContain(sentinelHeading);
			expect(llmsFullTxt.toLowerCase()).not.toContain('website-spec');
			expect(llmsFullTxt).not.toContain(sentinelHeading);

			const expectedSlugs = [
				'introduction',
				'installation',
				'ai-agent-docs',
				'preprocessor-directives',
				'include-linker',
				'multi-format-output',
				'transforms',
				'error-line-mapping',
				'cli-and-api',
				'limitations',
			];

			let lastIdx = -1;
			for (const slug of expectedSlugs) {
				const token = `(documentation.html#${slug})`;
				const idx = llmsTxt.indexOf(token);
				expect(idx).toBeGreaterThan(lastIdx);
				lastIdx = idx;

				expect(llmsFullTxt).toContain(`<!-- Source: docs/${slug}.md -->`);
			}

			const llmsLinks = extractMarkdownLinks(llmsTxt);
			for (const href of llmsLinks) {
				if (!/^https?:\/\//i.test(href)) {
					expect(href.startsWith('/')).toBe(false);
				}
			}

			// Even if roadmap/website-spec.md is injected into docs/structure.md, it must stay excluded
			const tempStructurePath = path.join(tempRoot, 'docs', 'structure.md');
			fs.appendFileSync(
				tempStructurePath,
				'\n- `roadmap/website-spec.md`: Website Spec\n',
			);
			const injectedResult = generateLlmsTxt(tempRoot);
			expect(injectedResult.docCount).toBe(10);
			const injectedLlmsTxt = fs.readFileSync(injectedResult.llmsTxtPath, 'utf-8');
			const injectedLlmsFull = fs.readFileSync(
				injectedResult.llmsFullTxtPath,
				'utf-8',
			);
			expect(injectedLlmsTxt.toLowerCase()).not.toContain('website-spec');
			expect(injectedLlmsTxt).not.toContain(sentinelHeading);
			expect(injectedLlmsFull.toLowerCase()).not.toContain('website-spec');
			expect(injectedLlmsFull).not.toContain(sentinelHeading);
		} finally {
			fs.rmSync(tempRoot, { recursive: true, force: true });
		}
	});

	test('all 10 docs render safely, preserve WGSL generics and snake_case, and have valid relative links and anchors', () => {
		const structure = parseDocsStructure(
			fs.readFileSync(path.join(DOCS_DIR, 'structure.md'), 'utf-8'),
		);
		const validFiles = new Set(structure.entries.map((e) => e.file));
		const renderedByFile = new Map<string, string>();
		const headingsByFile = new Map<string, Set<string>>();

		for (const entry of structure.entries) {
			const filePath = path.join(DOCS_DIR, entry.file);
			expect(fs.existsSync(filePath)).toBe(true);

			const content = fs.readFileSync(filePath, 'utf-8');
			expect(content.trim().length).toBeGreaterThan(0);
			expect(content.toLowerCase()).not.toContain('website-spec.md');

			const html = renderMarkdown(content);
			expect(html).toMatch(/<h1 id="[^"]+">/);
			expect(html).not.toContain('<script');
			expect(html).not.toContain('<span class="unsafe-link">');
			expect(html).not.toContain('<em>proj');
			expect(html).not.toContain('<em>main');

			renderedByFile.set(entry.file, html);
			headingsByFile.set(entry.file, extractHeadingIds(html));
		}

		// Verify WGSL generic preservation in Phase 3 docs
		const outputHtml = renderedByFile.get('multi-format-output.md') ?? '';
		expect(outputHtml).toContain(
			'<span class="tok-type">vec3</span>&lt;<span class="tok-type">f32</span>&gt;',
		);
		const transformsHtml = renderedByFile.get('transforms.md') ?? '';
		expect(transformsHtml).toContain(
			'<span class="tok-type">vec4</span>&lt;<span class="tok-type">f32</span>&gt;',
		);
		expect(transformsHtml).toContain('vec3&lt;f32&gt;');

		// Verify all links across all 10 docs (including anchored .md#anchor targets)
		for (const entry of structure.entries) {
			const content = fs.readFileSync(path.join(DOCS_DIR, entry.file), 'utf-8');
			const hrefs = extractMarkdownLinks(content);

			for (const href of hrefs) {
				const rewritten = rewriteMarkdownHref(href);
				expect({ file: entry.file, href, safe: rewritten.safe }).toEqual({
					file: entry.file,
					href,
					safe: true,
				});

				if (rewritten.external) {
					continue;
				}

				expect({ file: entry.file, href, startsWithSlash: href.startsWith('/') }).toEqual({
					file: entry.file,
					href,
					startsWithSlash: false,
				});
				expect(rewritten.href.startsWith('/')).toBe(false);

				const hashIndex = href.indexOf('#');
				const rawTarget = hashIndex === -1 ? href : href.slice(0, hashIndex);
				const anchor = hashIndex === -1 ? undefined : href.slice(hashIndex + 1);
				const normalizedTarget = rawTarget.replace(/^\.\//, '');

				if (normalizedTarget.endsWith('.md')) {
					expect(validFiles.has(normalizedTarget)).toBe(true);
					if (anchor) {
						const targetHeadings = headingsByFile.get(normalizedTarget);
						expect(targetHeadings?.has(anchor)).toBe(true);
					}
				} else if (normalizedTarget.endsWith('.html')) {
					expect(fs.existsSync(path.join(SITE_DIR, normalizedTarget))).toBe(true);
				}
			}
		}
	});

	test('verifies factual coverage across all 5 Phase 3 docs', () => {
		const multiFormat = fs.readFileSync(
			path.join(DOCS_DIR, 'multi-format-output.md'),
			'utf-8',
		);
		expect(multiFormat).toContain('.wgsl');
		expect(multiFormat).toContain('.js');
		expect(multiFormat).toContain('.ts');
		expect(multiFormat).toContain('export default');
		expect(multiFormat).toContain('module.exports');
		expect(multiFormat).toContain('\\\\');
		expect(multiFormat).toContain('\\`');
		expect(multiFormat).toContain('\\${');
		expect(multiFormat).toContain('Export type should not be specified for non-js outputs');
		expect(multiFormat).toContain('outputPath');

		const transforms = fs.readFileSync(
			path.join(DOCS_DIR, 'transforms.md'),
			'utf-8',
		);
		expect(transforms).toContain('Only one of obfuscate, minify, prettify can be used');
		expect(transforms).toContain('minify');
		expect(transforms).toContain('prettify');
		expect(transforms).toContain('obfuscate');
		expect(transforms).toContain('#binding');
		expect(transforms).toContain('#entrypoint');
		expect(transforms).toContain('"main"');
		expect(transforms).toContain('//#!binding');
		expect(transforms).toContain('5 non-critical');
		expect(transforms).toContain('4,680');
		expect(transforms).toContain('yz');
		expect(transforms).toContain('xyz');
		expect(transforms).toContain('rba');

		const errorMapping = fs.readFileSync(
			path.join(DOCS_DIR, 'error-line-mapping.md'),
			'utf-8',
		);
		expect(errorMapping).toContain('WgslPlusError');
		expect(errorMapping).toContain('WgslPlusErrorLocation');
		expect(errorMapping).toContain('SourceOrigin');
		expect(errorMapping).toContain('columnsUnmapped');
		expect(errorMapping).toContain('CRLF');
		expect(errorMapping).toContain('<file>:<line>:<column>: <message>');
		const errorMappingHtml = renderMarkdown(errorMapping);
		expect(errorMappingHtml).toContain('<h2 id="wgslpluserror">WgslPlusError</h2>');

		const cliAndApi = fs.readFileSync(
			path.join(DOCS_DIR, 'cli-and-api.md'),
			'utf-8',
		);
		expect(cliAndApi).toContain(PACKAGE_VERSION);
		for (const flag of [
			'-o, --output',
			'-t, --export-type',
			'-b, --obfuscate',
			'-m, --minify',
			'-p, --prettify',
			'-V, --version',
			'-h, --help',
		]) {
			expect(cliAndApi).toContain(flag);
		}
		expect(cliAndApi).toContain('process.exit(1)');
		for (const sym of [
			'compile',
			'advanced',
			'WgslPlusError',
			'CompileOptions',
			'CompileResult',
			'ExportType',
			'OutputFormat',
			'AdvancedApi',
			'WgslPlusErrorLocation',
		]) {
			expect(cliAndApi).toContain(sym);
		}

		const limitations = fs.readFileSync(
			path.join(DOCS_DIR, 'limitations.md'),
			'utf-8',
		);
		expect(limitations).toContain(PACKAGE_VERSION);
		expect(limitations).toContain('1.0.1');
		const cliSource = fs.readFileSync(
			path.join(REPO_ROOT, 'src', 'cli.ts'),
			'utf-8',
		);
		expect(cliSource).toContain("const VERSION = '1.0.1';");
		expect(limitations).toContain('#pragma');
		expect(limitations).toContain('#error');
		expect(limitations).toContain('5 non-critical');
		expect(limitations).toContain('4,680');
		expect(limitations).toContain('Copyright (c) 2025 Joshua Sideris');
		expect(limitations).toContain('ask permission');
		expect(limitations).toContain('simple-compute-shaders');
		expect(renderMarkdown(limitations)).toContain('callout-warning');
	});

	test('live library behavior matches documented multi-format, transform, and WgslPlusError semantics', () => {
		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-docs-phase3-'));
		try {
			const writeFixture = (name: string, content: string): string => {
				const target = path.join(tempDir, name);
				fs.mkdirSync(path.dirname(target), { recursive: true });
				fs.writeFileSync(target, content);
				return target;
			};

			// 1. Multi-format output & template-literal escaping
			const escapeInput = writeFixture(
				'escape.wgsl',
				'// Path: C:\\shaders\\note — `template` ${value}\nfn main() -> vec3<f32> {\n  return vec3<f32>(1.0, 0.5, 0.0);\n}\n',
			);
			const wgslOut = compile({ input: escapeInput });
			expect(wgslOut.outputPath).toBeUndefined();
			expect(wgslOut.code).toContain('C:\\shaders\\note');

			const jsEsm = compile({ input: escapeInput, format: 'js' });
			expect(jsEsm.code.startsWith('export default `')).toBe(true);
			expect(jsEsm.code).toContain('C:\\\\shaders\\\\note');
			expect(jsEsm.code).toContain('\\`template\\`');
			expect(jsEsm.code).toContain('\\${value}');

			const jsCjs = compile({ input: escapeInput, format: 'js', exportType: 'commonjs' });
			expect(jsCjs.code.startsWith('module.exports = `')).toBe(true);

			const tsPath = path.join(tempDir, 'nested', 'out.ts');
			const tsDisk = compile({ input: escapeInput, output: tsPath });
			expect(tsDisk.outputPath).toBe(path.resolve(tsPath));
			expect(fs.existsSync(tsPath)).toBe(true);
			expect(tsDisk.code.startsWith('export default `')).toBe(true);

			expect(() =>
				compile({ input: escapeInput, format: 'ts', exportType: 'esm' }),
			).toThrow('Export type should not be specified for non-js outputs');
			expect(() =>
				compile({ input: escapeInput, format: 'wgsl', exportType: 'commonjs' }),
			).toThrow('Export type should not be specified for non-js outputs');

			// 2. Transform mutual exclusion, #binding/#entrypoint under obfuscate vs stripped without obfuscate
			expect(() =>
				compile({ input: escapeInput, minify: true, prettify: true }),
			).toThrow('Only one of obfuscate, minify, prettify can be used');

			const obfInput = writeFixture(
				'obf.wgsl',
				[
					'#binding "uniforms"',
					'#entrypoint "vs_main"',
					'struct CameraData {',
					'  view_proj: mat4x4<f32>,',
					'  tint: vec4<f32>,',
					'};',
					'@group(0) @binding(0) var<uniform> uniforms: CameraData;',
					'@vertex',
					'fn vs_main(@location(0) pos: vec3<f32>) -> @builtin(position) vec4<f32> {',
					'  return uniforms.view_proj * vec4<f32>(pos, 1.0);',
					'}',
				].join('\n'),
			);
			const obfOut = compile({ input: obfInput, obfuscate: true });
			expect(obfOut.code).toMatch(/^\/\/#!binding uniforms _[0-9a-z]+\n/);
			expect(obfOut.code).toContain('fn vs_main(');

			const plainOut = compile({ input: obfInput });
			expect(plainOut.code).not.toContain('#binding');
			expect(plainOut.code).not.toContain('#entrypoint');

			const defaultMainInput = writeFixture(
				'default-main.wgsl',
				'fn main() -> f32 { let helper = 1.0; return helper; }\n',
			);
			const defaultMainObf = compile({ input: defaultMainInput, obfuscate: true });
			expect(defaultMainObf.code).toContain('fn main(');

			// 3. WgslPlusError with columnsUnmapped on macro-expanded line & no disk write on failure
			const errHelper = writeFixture(
				'err-helper.wgsl',
				'#define WIDTH 800\nlet x = WIDTH; $\n',
			);
			const errRoot = writeFixture('err-root.wgsl', '#include "err-helper.wgsl"\n');
			const neverWritten = path.join(tempDir, 'should-not-exist', 'out.wgsl');

			let caught: unknown;
			try {
				compile({ input: errRoot, output: neverWritten, minify: true });
			} catch (err) {
				caught = err;
			}
			expect(caught).toBeInstanceOf(WgslPlusError);
			const wgslErr = caught as WgslPlusError;
			expect(wgslErr.file).toBe(errHelper);
			expect(wgslErr.line).toBe(2);
			expect(wgslErr.column).toBeUndefined();
			expect(fs.existsSync(neverWritten)).toBe(false);

			// 4. Standalone preprocess unmatched #if (no file, line 2)
			let unmatchedErr: unknown;
			try {
				advanced.preprocess('fn ok() {}\n#if 1\nfn kept() {}');
			} catch (err) {
				unmatchedErr = err;
			}
			expect(unmatchedErr).toBeInstanceOf(WgslPlusError);
			const unmatched = unmatchedErr as WgslPlusError;
			expect(unmatched.file).toBeUndefined();
			expect(unmatched.line).toBe(2);
			expect(unmatched.message).toBe('2: Unmatched #if, #ifdef, or #ifndef');

			// 5. Missing #include diagnostic via advanced.link
			const missingRoot = writeFixture(
				'missing-root.wgsl',
				'fn header() {}\n#include "missing.wgsl"\n',
			);
			let missingErr: unknown;
			try {
				advanced.link([missingRoot]);
			} catch (err) {
				missingErr = err;
			}
			expect(missingErr).toBeInstanceOf(WgslPlusError);
			const missing = missingErr as WgslPlusError;
			expect(missing.file).toBe(missingRoot);
			expect(missing.line).toBe(2);
			expect(missing.message).toMatch(/Linked file not found: missing\.wgsl/);

			// 6. Circular #include diagnostic via advanced.link (a.wgsl -> b.wgsl -> a.wgsl)
			const cycleA = writeFixture('a.wgsl', '#include "b.wgsl"\nfn fa() {}\n');
			const cycleB = writeFixture(
				'b.wgsl',
				'fn fb() {}\n// cycle next\n#include "a.wgsl"\n',
			);
			let cycleErr: unknown;
			try {
				advanced.link([cycleA]);
			} catch (err) {
				cycleErr = err;
			}
			expect(cycleErr).toBeInstanceOf(WgslPlusError);
			const cycle = cycleErr as WgslPlusError;
			expect(cycle.file).toBe(cycleB);
			expect(cycle.line).toBe(3);
			expect(cycle.message).toMatch(
				/Circular dependency detected: .*a\.wgsl -> b\.wgsl -> a\.wgsl/,
			);
		} finally {
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	});
});

describe('Documentation viewer integration (HTML, TS entrypoint, CSS & module isolation)', () => {
	test('real docs/structure.md renders complete sidebar, pager, and resolves hash routes accurately', () => {
		const rawStructure = fs.readFileSync(
			path.join(DOCS_DIR, 'structure.md'),
			'utf-8',
		);
		const realStructure = parseDocsStructure(rawStructure);

		const sidebarHtml = renderDocsSidebar(realStructure, 'error-line-mapping');
		expect(sidebarHtml).toContain(
			'<h2 class="docs-sidebar-heading">Getting Started</h2>',
		);
		expect(sidebarHtml).toContain(
			'<h2 class="docs-sidebar-heading">Language &amp; Pipeline</h2>',
		);
		expect(sidebarHtml).toContain(
			'<h2 class="docs-sidebar-heading">Reference</h2>',
		);
		for (const entry of realStructure.entries) {
			expect(sidebarHtml).toContain(`href="#${entry.slug}"`);
		}
		expect(sidebarHtml).not.toContain('href="/');
		expect(sidebarHtml.match(/aria-current="page"/g) ?? []).toHaveLength(1);
		expect(sidebarHtml).toContain(
			'<a class="docs-sidebar-link is-active" href="#error-line-mapping" aria-current="page">Error &amp; Line Mapping</a>',
		);

		const firstPager = renderDocsPager(realStructure, 'introduction');
		expect(firstPager).not.toContain('docs-pager-prev');
		expect(firstPager).toContain('docs-pager-next');
		expect(firstPager).toContain('href="#installation"');
		expect(firstPager).not.toContain('href="/');

		const middlePager = renderDocsPager(realStructure, 'transforms');
		expect(middlePager).toContain('docs-pager-prev');
		expect(middlePager).toContain('href="#multi-format-output"');
		expect(middlePager).toContain('docs-pager-next');
		expect(middlePager).toContain('href="#error-line-mapping"');
		expect(middlePager).not.toContain('href="/');

		const lastPager = renderDocsPager(realStructure, 'limitations');
		expect(lastPager).toContain('docs-pager-prev');
		expect(lastPager).toContain('href="#cli-and-api"');
		expect(lastPager).not.toContain('docs-pager-next');
		expect(lastPager).not.toContain('href="/');

		expect(resolveDocRoute('', realStructure)).toEqual({
			kind: 'page',
			entry: realStructure.entries[0],
		});
		expect(resolveDocRoute('#', realStructure)).toEqual({
			kind: 'page',
			entry: realStructure.entries[0],
		});
		expect(resolveDocRoute('#transforms', realStructure)).toEqual({
			kind: 'page',
			entry: realStructure.entries[6],
		});
		expect(resolveDocRoute('#CLI-AND-API', realStructure)).toEqual({
			kind: 'page',
			entry: realStructure.entries[8],
		});
		expect(resolveDocRoute('#cli-and-api.md', realStructure)).toEqual({
			kind: 'page',
			entry: realStructure.entries[8],
		});
		expect(resolveDocRoute('#./cli-and-api.md', realStructure)).toEqual({
			kind: 'page',
			entry: realStructure.entries[8],
		});
		expect(resolveDocRoute('#error-line-mapping/wgslpluserror', realStructure)).toEqual({
			kind: 'page',
			entry: realStructure.entries[7],
			anchor: 'wgslpluserror',
		});

		for (const rejected of [
			'#nonexistent',
			'#roadmap/website-spec',
			'#../escape',
			'#/abs',
		]) {
			expect(resolveDocRoute(rejected, realStructure).kind).toBe('unknown');
		}
	});

	test('site/documentation.html wires ./documentation.ts and preserves accessibility and layout contracts', () => {
		const html = fs.readFileSync(
			path.join(SITE_DIR, 'documentation.html'),
			'utf-8',
		);

		expect(html).toContain('<script type="module" src="./documentation.ts"></script>');
		expect(html).not.toContain('./scripts/chrome-entry.ts');
		expect(html).toContain('<link rel="stylesheet" href="./styles/site-base.css" />');
		expect(html).toContain(
			'<link rel="stylesheet" href="./styles/docs-content-styles.css" />',
		);
		expect(html).not.toMatch(/\b(?:href|src)="\//);

		expect(html).toContain('<html lang="en">');
		expect(html).toContain('<body data-page="docs">');
		expect(html).toContain('<a class="skip-link" href="#main-content">');
		expect(html).toContain('<main id="main-content" class="docs-layout">');
		expect(html.match(/aria-current="page"/g) ?? []).toHaveLength(1);
		expect(html).toMatch(
			/<a[^>]*href="documentation\.html"[^>]*aria-current="page"[^>]*>/,
		);

		expect(html).toContain('id="docs-sidebar-toggle"');
		expect(html).toContain('class="docs-sidebar-toggle"');
		expect(html).toContain('type="button"');
		expect(html).toContain('aria-expanded="false"');
		expect(html).toContain('aria-controls="docs-sidebar"');

		expect(html).toContain(
			'<aside id="docs-sidebar" class="docs-sidebar" aria-label="Documentation navigation"></aside>',
		);
		expect(html).toContain(
			'<article id="docs-content" class="docs-content" aria-live="polite">',
		);
	});

	test('site/styles/docs-content-styles.css defines responsive collapsible sidebar, callouts, syntax tokens, and layout polish', () => {
		const css = fs.readFileSync(
			path.join(SITE_DIR, 'styles', 'docs-content-styles.css'),
			'utf-8',
		);

		const mediaIndex = css.indexOf('@media (max-width: 768px)');
		expect(mediaIndex).toBeGreaterThan(-1);
		const mobileBlock = css.slice(mediaIndex);
		expect(mobileBlock).toMatch(/\.docs-mobile-bar\s*\{[^}]*display:\s*flex;/);
		expect(mobileBlock).toMatch(/\.docs-sidebar\s*\{[^}]*display:\s*none;/);
		expect(mobileBlock).toMatch(/\.docs-sidebar\.is-open\s*\{[^}]*display:\s*block;/);
		expect(mobileBlock).toMatch(/\.docs-sidebar-link\s*\{[^}]*min-height:\s*44px;/);
		expect(css).toMatch(/\.docs-sidebar-toggle\s*\{[^}]*min-height:\s*44px;/);

		for (const calloutSelector of [
			'.callout',
			'.callout-note',
			'.callout-warning',
			'.callout-danger',
			'.callout-title',
		]) {
			expect(css).toContain(calloutSelector);
		}

		for (const tokenClass of [
			'.tok-comment',
			'.tok-directive',
			'.tok-attr',
			'.tok-keyword',
			'.tok-type',
			'.tok-string',
			'.tok-number',
			'.tok-flag',
		]) {
			expect(css).toContain(tokenClass);
		}

		expect(css).toContain('scroll-margin-top: calc(var(--nav-height) + 1rem);');
		expect(css).toContain('.docs-pager');
		expect(css).toContain('.docs-pager-prev');
		expect(css).toContain('.docs-pager-next');
		expect(css).toContain('.docs-not-found');
		expect(css).toContain('.docs-content hr');
		expect(css).toMatch(/\.docs-content pre[\s\S]*?overflow-x:\s*auto;/);
		expect(css).toMatch(/\.docs-content table\s*\{[^}]*overflow-x:\s*auto;/);
	});

	test('site/documentation.ts satisfies viewer entrypoint contract without being imported in Jest', () => {
		const source = fs.readFileSync(
			path.join(SITE_DIR, 'documentation.ts'),
			'utf-8',
		);

		expect(source).toContain("mountChrome('docs', document)");
		expect(source).toContain("import structureMarkdown from '../docs/structure.md?raw';");
		expect(source).toContain("import.meta.glob<string>('../docs/*.md',");
		expect(source).toContain("query: '?raw'");
		expect(source).toContain('eager: true');
		expect(source).toContain("import: 'default'");

		expect(source).toContain("lower === 'structure.md'");
		expect(source).toContain("lower === 'roadmap/website-spec.md'");
		expect(source).toContain("lower.endsWith('website-spec.md')");
		expect(source).toContain("normalized.startsWith('/')");
		expect(source).toContain("normalized.includes('..')");

		expect(source).toContain("window.addEventListener('hashchange'");
		expect(source).toMatch(/getElementById\(\s*'docs-sidebar-toggle'/);
		expect(source).toContain("setAttribute('aria-expanded'");
		expect(source).toContain("target.closest('a')");
		expect(source).toContain("event.key === 'Escape'");
		expect(source).toContain('toggleBtn?.focus()');

		expect(source).toContain('class="docs-not-found"');
		expect(source).toContain('escapeHtml(');
		expect(source).toContain('href="#${escapeHtml(fallbackSlug)}"');
		expect(source).not.toContain('href="/');
		expect(source).toContain("route.rawSlug === 'main-content'");
		expect(source).toContain('findHeadingInContent(');
		expect(source).toContain('document.title =');
	});

	test('browser modules stay free of Node built-ins and Node-only src/ imports, and site/utils/ stays free of Vite syntax', () => {
		const browserModules = [
			'utils/highlight.ts',
			'utils/markdown.ts',
			'utils/docs-structure.ts',
			'components/chrome.ts',
			'documentation.ts',
		];

		const forbiddenImportPatterns = [
			/from\s+['"](?:node:)?(?:fs|path|os|child_process|crypto|http|https|url)['"]/,
			/require\(\s*['"](?:node:)?(?:fs|path|os|child_process|crypto|http|https|url)['"]\s*\)/,
			/from\s+['"][^'"]*src\/(?:index|advanced|compile|tools\/link|tools\/generate-output)(?:\.[jt]s)?['"]/,
		];

		for (const relPath of browserModules) {
			const content = fs.readFileSync(path.join(SITE_DIR, relPath), 'utf-8');
			for (const pattern of forbiddenImportPatterns) {
				expect({ relPath, matched: pattern.test(content) }).toEqual({
					relPath,
					matched: false,
				});
			}
		}

		const utilModules = [
			'utils/highlight.ts',
			'utils/markdown.ts',
			'utils/docs-structure.ts',
		];
		for (const relPath of utilModules) {
			const content = fs.readFileSync(path.join(SITE_DIR, relPath), 'utf-8');
			expect(content).not.toContain('import.meta.glob');
			expect(content).not.toContain('?raw');
		}
	});
});
