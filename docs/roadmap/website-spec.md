# WGSL-Plus Project Website Specification

> **Status:** Spec only — do **not** implement the site in this change set.  
> **Operator role:** Orchestrate the build later from this document.  
> **Gold standard:** [Gearbox2D](https://gearboxphysics.com/2d/) (`JSideris/Gearbox2D`) — clean, fast, static multi-page Vite site.  
> **Anti-pattern:** Do **not** mirror Gearbox3D’s heavy SPA / overbuilt app shell.

This specification defines a complete, build-ready static project website for **`wgsl-plus`** (`JSideris/wgsl-plus`), version **1.1.0**. Every API signature, CLI flag, preprocessor directive, and behavioral claim below is taken from the repository’s `src/`, `tests/`, `package.json`, `readme.md`, and `LICENSE`. Invented APIs are forbidden.

---

## 1. Goals & Non-Goals

### 1.1 Goals

1. Ship a **static, multi-page Vite site** (plain HTML + CSS + TypeScript modules) that documents, demonstrates, and benchmarks `wgsl-plus`.
2. Stay **portable** under GitHub Pages and subpath proxies via `base: './'` and relative asset URLs.
3. Match Gearbox2D’s **information architecture and engineering taste**: sidebar docs viewer, hash-routed showcase, measurable benchmarks page, `llms.txt` for agents — without WASM physics, canvas simulations, or SPA frameworks.
4. Make the site the **canonical homepage** already declared in `package.json`:  
   `https://jsideris.github.io/wgsl-plus/`.

### 1.2 Non-Goals

- No React / Vue / Svelte / Next / Astro app shells.
- No server-side rendering or backend.
- No WebGPU runtime requirement for the core docs/showcase (browser demos may *optionally* show WebGPU when available; preprocessing demos must work without a GPU).
- Do not invent preprocessor directives, CLI flags, or package exports that are absent from the library.

---

## 2. Product Snapshot (Source of Truth)

| Field | Value |
| --- | --- |
| npm package | `wgsl-plus` |
| Version (at spec time) | `1.1.0` |
| Description | A WGSL preprocessor, prettifier, minifier, obfuscator, and compiler with C-style macros, conditional compilation, file linking, and multi-format output for WebGPU shaders. |
| Author | Joshua Sideris |
| License | MIT (Copyright (c) 2025 Joshua Sideris) |
| Repository | `https://github.com/JSideris/wgsl-plus` |
| Issues | `https://github.com/JSideris/wgsl-plus/issues` |
| Homepage | `https://jsideris.github.io/wgsl-plus/` |
| Entry | `./dist/index.js` / `./dist/index.d.ts` |
| CLI bin | `wgsl-plus` → `./dist/cli.js` |
| Runtime dependency | `commander` `^13.1.0` |
| Related (footer only) | [simple-compute-shaders](https://www.npmjs.com/package/simple-compute-shaders) |

### 2.1 Public programmatic API (exact)

Exported from `src/index.ts`:

```ts
import {
	compile,
	advanced,
	WgslPlusError,
} from 'wgsl-plus';

import type {
	CompileOptions,
	CompileResult,
	ExportType,      // 'esm' | 'commonjs'
	OutputFormat,    // 'wgsl' | 'js' | 'ts'
	AdvancedApi,
	WgslPlusErrorLocation,
} from 'wgsl-plus';
```

#### `compile(options: CompileOptions): CompileResult`

```ts
interface CompileOptions {
	/** One or more `.wgsl` input file paths. */
	input: string | string[];
	/** Optional output file path (`.wgsl`, `.js`, or `.ts`). When set, the result is written to disk. */
	output?: string;
	/** In-memory output format when `output` is omitted. Defaults to `wgsl`. */
	format?: OutputFormat;
	/** Export style for JavaScript output. Defaults to `esm`. */
	exportType?: ExportType;
	/** Minify the linked and preprocessed WGSL. */
	minify?: boolean;
	/** Prettify the linked and preprocessed WGSL. */
	prettify?: boolean;
	/** Obfuscate identifiers in the linked and preprocessed WGSL. */
	obfuscate?: boolean;
}

interface CompileResult {
	code: string;
	outputPath?: string;
}
```

Pipeline order (from `src/compile.ts`):

1. Validate inputs (exist, `.wgsl` extension).
2. Enforce **at most one** of `obfuscate` | `minify` | `prettify`.
3. Resolve format from `output` extension or `format` (default `wgsl`).
4. For `.js` outputs, default `exportType` to `'esm'`; reject `exportType` on non-`.js` outputs.
5. Refuse writing `output` onto any top-level input or transitively `#include`d path (including inactive `#if 0` includes), including symlink / hard-link identity.
6. `linkWithOrigins` → `preprocessWgslWithOrigins`.
7. Strip `#binding` / `#entrypoint` lines **unless** obfuscating (obfuscator consumes them).
8. Apply at most one transform.
9. `generateOutput` → raw WGSL, or `export default \`...\`;` / `module.exports = \`...\`;`.

#### `advanced: AdvancedApi`

```ts
interface AdvancedApi {
	/** Preprocess WGSL source: macros, undef, and conditional compilation. */
	preprocess(code: string): string;
	/** Link WGSL files, recursively resolving `#include` directives. */
	link(importFiles: string[]): string;
}
```

#### `WgslPlusError`

```ts
type WgslPlusErrorLocation = {
	file?: string;
	line?: number;
	column?: number;
};

class WgslPlusError extends Error {
	file?: string;
	line?: number;
	column?: number;
	// message is prefixed as `file:line:column: …` when location parts exist
}
```

### 2.2 CLI (exact flags from `src/cli.ts`)

```
wgsl-plus <importFiles...> -o <outputFile> [options]
```

| Flag | Meaning |
| --- | --- |
| `-o, --output <path>` | **Required.** `.wgsl`, `.js`, or `.ts` |
| `-t, --export-type <type>` | `esm` or `commonjs` (JS only; default `esm`) |
| `-b, --obfuscate` | Obfuscate identifiers |
| `-m, --minify` | Minify |
| `-p, --prettify` | Prettify |
| `-V, --version` | Version (Commander) |
| `-h, --help` | Help |

Notes from CLI help text:

- Input files must be `.wgsl`.
- Use **one or none** of `--obfuscate`, `--prettify`, or `--minify`.
- Example invocations:

```bash
npx wgsl-plus input.wgsl -o output.wgsl
npx wgsl-plus a.wgsl b.wgsl -o output.js --export-type esm
npx wgsl-plus input.wgsl -o output.wgsl --obfuscate
```

> **Accuracy note for Operator:** `package.json` version is `1.1.0`, but `src/cli.ts` currently hardcodes `VERSION = '1.0.1'`. The site must document the **package** version from `package.json`. Optionally surface a footnote that the CLI string may lag until aligned — do not invent a “sync” API.

### 2.3 Preprocessor & linker directives (exact)

Supported line-leading directives (optional leading whitespace; must start the logical line outside comments):

| Directive | Role |
| --- | --- |
| `#include "path.wgsl"` | Recursive file include (linker). Relative to the including file. |
| `#define NAME` / `#define NAME value` | Object-like macro |
| `#define NAME(a, b) body` | Function-like macro |
| `#undef NAME` | Remove macro |
| `#ifdef NAME` / `#ifndef NAME` | Defined / not-defined tests |
| `#if EXPR` / `#elif EXPR` / `#else` / `#endif` | Conditional compilation |
| `#binding "name"` | Binding name preserved under obfuscation; stripped otherwise |
| `#entrypoint "name"` | Entry point preserved under obfuscation; stripped otherwise. If none specified, obfuscator assumes `"main"`. |

**Not supported** (document explicitly): `#pragma`, `#error`.

**Expression operators in `#if` / `#elif`** (from `evaluator.ts`):

- `defined(NAME)`
- Arithmetic / comparisons via evaluated expression
- `==`, `!=`, `&&`, `||`, `!`
- Identifier token comparison for cases like `RENDERER == VULKAN` after object-macro expansion
- String literals are **rejected** in preprocessor expressions
- Empty / malformed expressions throw `WgslPlusError` (or errors wrapped into one during preprocess/link)

**Include-once / cycle rules** (from `link.ts` + `tests/include-once.test.ts`):

- A file expanded while its enclosing conditional branch is **active** is recorded and not emitted again (diamond graphs stay linear; first-seen order).
- `#include` inside inactive branches is **not** expanded and does **not** mark the file included (so `#if 0` / `#else` graphs still see the active copy).
- Circular includes throw `WgslPlusError` with message `Circular dependency detected: a.wgsl -> b.wgsl -> …` and location on the offending `#include`.
- Missing includes throw `Linked file not found: …` with file + 1-based line of the including directive.

**Source origins:**

- Linker and preprocessor maintain per-line `SourceOrigin` (`file?`, `line`, optional `columnsUnmapped`) so diagnostics map back through includes and `#if` stripping.

### 2.4 Transforms & limitations (document honestly)

From `readme.md` and implementation:

- Preprocessor directives must be at the beginning of a line (optional whitespace before `#`).
- Macros are textually expanded before further compilation.
- Obfuscator: vector swizzle names (4000+ combinations such as `yz`, `xyz`, `rba`) are not renamed when they collide with struct members.
- Obfuscated output may prepend `//#!binding oldName newName` mapping comments.
- Prettifier currently has ~5 non-critical failing whitespace nuance tests — do not claim “perfect” formatting.
- WGSL-Plus does not scan for most shader semantic errors; it does catch certain invalid tokens and preprocessor/link failures.
- See Also: Simple Compute Shaders (footer / related tools only).

---

## 3. Information Architecture

Mirror Gearbox2D’s four primary surfaces + agent docs:

| Page | Path | Role |
| --- | --- | --- |
| Homepage | `site/index.html` | Hero, interactive preprocess demo, quick start, feature grid |
| Documentation | `site/documentation.html` + `docs/*.md` | Hash-routed markdown viewer |
| Examples / Playground | `site/showcase.html` + `site/examples/` | Concrete WGSL+ demos |
| Benchmarks | `site/benchmarks.html` + `site/benchmarks/` | Reproducible throughput benches |
| Agent docs | `site/public/llms.txt` (+ generated `llms-full.txt`) | LLM ingestion index |

Global chrome (every page):

- Brand wordmark **WGSL+** (or **wgsl-plus**) linking to `index.html`
- Nav: Home · Docs · Examples · Benchmarks · GitHub · npm
- Footer: MIT license year, author, repo / issues / npm links, “See also: simple-compute-shaders”, copyright matching `LICENSE`

---

## 4. Repository Layout (Target After Implementation)

```
wgsl-plus/
├── docs/
│   ├── roadmap/
│   │   └── website-spec.md          # this file
│   ├── structure.md                 # docs sidebar TOC (Gearbox2D pattern)
│   ├── introduction.md
│   ├── installation.md
│   ├── preprocessor-directives.md
│   ├── include-linker.md
│   ├── multi-format-output.md
│   ├── error-line-mapping.md
│   ├── cli-and-api.md
│   ├── transforms.md                # minify / prettify / obfuscate
│   ├── limitations.md
│   └── ai-agent-docs.md             # how to use llms.txt
├── site/
│   ├── index.html
│   ├── documentation.html
│   ├── showcase.html
│   ├── benchmarks.html
│   ├── home.css / home.ts           # homepage styles + hero demo
│   ├── styles/
│   │   ├── site-base.css            # shared tokens, nav, footer
│   │   ├── docs-content-styles.css
│   │   └── examples-styles.css
│   ├── utils/
│   │   ├── markdown.ts              # lightweight MD→HTML (Gearbox2D-style)
│   │   ├── browser-link.ts          # in-memory #include flatten matching link.ts
│   │   └── wrap-output.ts           # generateOutput string templates for the browser
│   ├── examples/
│   │   ├── categories/
│   │   │   ├── composition-examples.ts
│   │   │   ├── conditional-examples.ts
│   │   │   ├── output-examples.ts
│   │   │   └── diagnostics-examples.ts
│   │   └── fixtures/                # .wgsl trees used by demos
│   ├── benchmarks/
│   │   ├── scenarios.ts
│   │   ├── runners.ts
│   │   └── fixtures/                # small / medium / large shader graphs
│   ├── public/
│   │   ├── favicon.ico / favicon.svg
│   │   ├── icon-192.png / icon-512.png
│   │   ├── apple-touch-icon.png
│   │   ├── social-card.png          # 1200×630 OG image
│   │   ├── site.webmanifest
│   │   ├── llms.txt
│   │   └── llms-full.txt            # generated at site:build
│   └── tsconfig.json
├── scripts/
│   ├── generate-llms-txt.js         # concatenate docs → llms-full.txt
│   └── (optional) vite plugins
├── vite.config.ts                   # root: 'site', base: './', outDir: dist-site
├── .github/workflows/
│   └── site.yml                     # test + site build + gh-pages
└── package.json                     # add site / site:build scripts
```

Website build output directory is **`dist-site/`** at the repo root (gitignored). `dist/` remains the TypeScript library emit that npm publishes.

Library sources under `src/` and tests under `tests/` remain authoritative. Browser demos must call the real string-only preprocessor; linking demos use a Node-free helper over in-memory fixtures. Never alias or import `src/index.ts`, `src/advanced.ts`, `src/compile.ts`, or `src/tools/link.ts` into the static bundle.

### 4.1 Browser demo strategy (critical)

`compile`, `advanced.link`, and `src/advanced.ts` pull Node `fs` / `path`. `src/index.ts` re-exports those Node modules, so the package entry is not a browser-safe import. `src/tools/generate-output.ts` imports Node `path`.

**Browser-safe preprocess entry:** default export of `src/tools/preprocessing/preprocess-wgsl.ts` (`preprocessWgsl`). That function is what `advanced.preprocess` wraps, and the module graph under `tools/preprocessing/` plus `source-origin.ts` / `error.ts` has no `fs` imports. Leftover `#include` lines throw `Unexpected #include directive (includes must be resolved during linking)` from `conditional-processor.ts`.

For the static site:

1. **Preprocess-only playground (string in, string out):** import `preprocessWgsl` and pass source that contains macros / conditionals and **no** `#include`. Use this for fixture modes that are already flattened.
2. **Homepage and any demo whose left pane shows `#include`:** flatten the fixture graph first with the site’s in-memory linker (step 3), then pass the linked string to `preprocessWgsl`. Feeding `#include` straight into `preprocessWgsl` fails.
3. **Link / compile demos:** pre-bake fixture graphs into `Map<path, source>` and provide `site/utils/browser-link.ts` (or equivalent) that mirrors `link.ts` include resolution: recursive includes, include-once on active branches, inactive `#if` / `#else` behavior, and cycle detection. After flatten, run `preprocessWgsl`.
4. **Multi-format preview:** wrap the processed WGSL with the same string templates as `generateOutput` (`export default \`...\`;` / `module.exports = \`...\`;` and the same escaping of `` ` ``, `\`, `${`). Implement that wrapper in site code; do not import `generateOutput` in the browser.
5. Document in the showcase that full CLI / `compile({ input, output })` / `advanced.link` are Node APIs. Browser demos show preprocessing and linking semantics faithfully.

The browser does not run the npm CLI binary.

---

## 5. Page Specifications

### 5.1 Homepage — `site/index.html`

**Composition (first viewport):** one composition — brand-forward, not a dashboard.

Must include:

1. **Brand hero** — “WGSL+” as the dominant name; short headline under it, e.g.  
   *C-style preprocessing and linking for WebGPU shaders.*  
   One supporting sentence on macros, `#include`, multi-format output.  
   CTA group: `Get started` → `#quick-start` or docs; `View on GitHub`; `npm install wgsl-plus`.
2. **Interactive or side-by-side visual demo** of preprocessing / linking:  
   - Left: WGSL+ source with `#include`, `#define`, `#if` / `#ifdef` (virtual multi-file fixture).  
   - Right: live output after **in-memory link, then `preprocessWgsl`** (§4.1). `#include` must be resolved before preprocess; leftover includes throw.  
   - Controls: toggle a feature flag define; switch output preview tabs (`wgsl` / `js` ESM snippet / `ts` snippet) using the same wrapping rules as `generateOutput` (site-side wrapper; see §4.1).  
   - No detached floating badges over the demo media.
3. **Quick-start** — install + usage:

```bash
npm install -g wgsl-plus
# or
npx wgsl-plus input.wgsl -o output.wgsl
```

```ts
import { compile } from 'wgsl-plus';

const { code } = compile({
	input: 'shaders/main.wgsl',
	format: 'wgsl',
});
```

4. **Feature grid** (one job each; no card chrome unless needed for interaction):  
   File linking · C-like macros & conditionals · Multi-format output (WGSL / JS / TS) · Minify / prettify / obfuscate · Source-mapped errors · CLI + programmatic API.
5. Clean global navigation as in §3.

**Visual:** see §7 Visual Design System. Prefer a shader-code atmosphere (monospace panes, subtle grid / gradient) — not flat white, not purple-glow clichés.

### 5.2 Documentation — `site/documentation.html` + `docs/*.md`

Pattern-match Gearbox2D:

- Sidebar generated from `docs/structure.md`.
- Hash routes: `documentation.html#introduction` → load `docs/introduction.md`.
- Vite `import.meta.glob('../docs/*.md', { query: '?raw', eager: true })`.
- Render with `site/utils/markdown.ts` + highlight.js (or equivalent lightweight highlighter).
- Mobile: collapsible sidebar at `≤768px`.

#### 5.2.1 Required `docs/structure.md`

```markdown
# Documentation Structure: wgsl-plus

## Getting Started
- `introduction.md`: Introduction
- `installation.md`: Installation
- `ai-agent-docs.md`: AI-Agent Docs / llms.txt

## Language & Pipeline
- `preprocessor-directives.md`: Preprocessor Directives
- `include-linker.md`: Include Linker & Include-Once Guards
- `multi-format-output.md`: Multi-Format Output
- `transforms.md`: Minify, Prettify & Obfuscate
- `error-line-mapping.md`: Error & Line Mapping

## Reference
- `cli-and-api.md`: CLI & Programmatic API Reference
- `limitations.md`: Notes & Limitations
```

#### 5.2.2 Doc page content requirements

Each markdown file must be accurate to the library:

| File | Must cover |
| --- | --- |
| `introduction.md` | What WGSL+ adds to WGSL; pipeline overview (link → preprocess → optional transform → emit); link to showcase |
| `installation.md` | `npm install -g wgsl-plus`, `npx`, local `npm install wgsl-plus`, `npm run build` / `npm link` for contributors; Node requirement implied by CLI/`fs` |
| `preprocessor-directives.md` | All directives in §2.3 with examples from `readme.md` / tests (feature toggling, platform-specific code, shader variants); `defined()`; no `#pragma`/`#error` |
| `include-linker.md` | `#include "…"`, recursive resolution, include-once, inactive-branch behavior, cycles, overwrite protection when using `compile` with `output` |
| `multi-format-output.md` | `.wgsl` passthrough; `.js` ESM vs CommonJS wrappers; `.ts` `export default`; escaping of `` ` ``, `\`, `${`; `format` vs `output` |
| `transforms.md` | Mutual exclusion of minify/prettify/obfuscate; `#binding`/`#entrypoint` preservation under obfuscation; swizzle caveat; `//#!binding` comments |
| `error-line-mapping.md` | `WgslPlusError` fields; message prefix formats (`file:line:column`); origins through includes and stripped `#if` branches; examples from `tests/error-locations.test.ts` / `directive-errors.test.ts` |
| `cli-and-api.md` | Full CLI table; `CompileOptions` / `CompileResult`; `advanced.preprocess` / `advanced.link`; typed exports |
| `limitations.md` | Verbatim-faithful notes from readme limitations + CLI version skew note |
| `ai-agent-docs.md` | Point agents to the project-relative files `llms.txt` and `llms-full.txt` beside `index.html` (canonical URLs `https://jsideris.github.io/wgsl-plus/llms.txt` and `https://jsideris.github.io/wgsl-plus/llms-full.txt`); describe site map. Origin-absolute `/llms.txt` is wrong on GitHub Pages project hosting. |

Internal doc links use relative `.md` names; the markdown parser must rewrite them to hashes (Gearbox2D behavior).

### 5.3 Examples / Interactive Playground — `site/showcase.html`

Gearbox2D-like shell adapted for a **compiler** product:

- Left sidebar of example categories + entries (`key` → `showcase.html#key`).
- Main pane: description (markdown), **input WGSL+**, **output pane**, optional controls (defines toggles, format select, transform select).
- “Show code” panel with copy button for the driving TypeScript / fixture sources.
- Reset control restores fixture defaults.
- Metrics strip (lightweight): preprocess/link wall time (ms), input bytes, output bytes, line count — **not** physics FPS.

#### Required example categories (concrete, library-grounded)

**A. Modular composition**

1. **Diamond include-once** — `common.wgsl` included from `a.wgsl` and `b.wgsl`; output contains `fn common()` exactly once (matches `tests/include-once.test.ts`).
2. **Nested includes** — `root → mid → leaf` with whitespace before `#include`.
3. **Multi-entry link** — multiple entry files concatenated in argument order (same order as `advanced.link([a, b])` on Node).

**B. Conditional feature flags**

4. **Shadow quality struct** — readme `SHADOW_QUALITY` nested `#if` example; toggle 0/1/2 and show emitted struct fields.
5. **Platform mobile/desktop** — `MOBILE` ifdef changing `MAX_LIGHTS` / `WORKGROUP_SIZE`.
6. **Shader variants** — `VARIANT_NORMAL_MAPPING` / `VARIANT_SKINNING` vertex input layout.

**C. Multi-target bundling**

7. **Emit WGSL / JS ESM / JS CJS / TS** — same linked source; show wrapper differences from `generateOutput`.
8. **Minify vs prettify vs obfuscate** — mutually exclusive; show size delta; obfuscate preserves `#entrypoint "main"` name. Browser showcase may pre-bake transform outputs from the Node library (or import the string-only `minify` / `prettify` / `obfuscate` modules if they stay `fs`-free). Do not import `compile` in the page.

**D. Diagnostics**

9. **Missing include** — expect `WgslPlusError` with file + line.
10. **Circular include** — cycle message with chain.
11. **Malformed `#if`** — empty condition / unbalanced parens / string literal rejected.
12. **Unexpected `#include` after link** — leftover include in preprocess throws (from conditional-processor).

Each example object shape (suggested):

```ts
type ShowcaseExample = {
	key: string;
	name: string;
	description: string; // markdown
	fixtures: Record<string, string>; // virtual paths → WGSL+
	entry: string | string[];
	mode: 'preprocess' | 'link' | 'compile-memory'; // preprocess = preprocessWgsl on include-free source; link / compile-memory = browser-link then preprocessWgsl
	controls?: Array<{ type: 'toggle' | 'select'; id: string; label: string; /* … */ }>;
	defaultFormat?: 'wgsl' | 'js' | 'ts';
	defaultExportType?: 'esm' | 'commonjs';
	defaultTransform?: 'none' | 'minify' | 'prettify' | 'obfuscate';
};
```

### 5.4 Benchmarks — `site/benchmarks.html`

Purpose: reproducible **compile/link/preprocess throughput**, not GPU frame times.

#### Methodology (must be documented on-page)

1. **Fixtures**
   - **Small:** single file, ~50–150 lines, few macros, no includes.
   - **Medium:** ~10–20 files, shallow include tree, mixed `#ifdef` / `#define`.
   - **Large:** ~50–100 files or generated graph with diamond includes, nested conditionals, and macro-heavy headers (generate in `site/benchmarks/fixtures/` at build or runtime from a deterministic seed).
2. **Operations measured** (separate timers via `performance.now()`):
   - `preprocessWgsl` only (string; same function as `advanced.preprocess`).
   - Browser-side link-equivalent flatten + `preprocessWgsl` (same as showcase helper).
   - Optional: Node harness script `scripts/bench-node.mjs` using real `compile` / `advanced.link` for CI-comparable numbers (publish results JSON under `site/public/measurements.json` when run in CI).
3. **Cold vs warm**
   - Cold: first N=1 run after load / after fixture swap.
   - Warm: median of M=25 runs after 5 warm-up iterations.
4. **Bundle output overhead**
   - Measure output UTF-8 byte length for `wgsl` vs `js` ESM wrapper vs `ts` wrapper vs minified WGSL vs obfuscated WGSL.
5. **Reporting**
   - Table: fixture × operation × cold ms × warm median ms × p95 × output bytes.
   - Environment line: user agent, hardware concurrency, library version from `package.json`.
   - “Run on your device” button; optional “download JSON” of last run.
6. **Honesty**
   - State that browser benches exclude Node `fs` cost; link to `scripts/bench-node.mjs` for full `compile({output})` I/O.
   - No competitor smear charts required (unlike Gearbox2D physics comparisons); optional future section only if another WGSL preprocessor is added with fair adapters.

### 5.5 Licensing, Attribution & Metadata

| Item | Spec |
| --- | --- |
| License page / footer | MIT; copyright **Joshua Sideris**, year **2025** (from `LICENSE`); link to raw `LICENSE` in repo |
| npm | Badge or text link to `https://www.npmjs.com/package/wgsl-plus` |
| GitHub | `https://github.com/JSideris/wgsl-plus` |
| Issues | package `bugs.url` |
| Citation | No CITATION.cff today — do **not** invent DOIs. Offer a simple bibsnippet optional block: author, title `wgsl-plus`, year, URL |
| Contributors | Point to GitHub contributors graph; note from readme: “Pull requests are welcome but please ask permission before changing the usage significantly.” |
| Third-party on site | Credit highlight.js / fonts / icons licenses in a short Attribution subsection on Limitations or footer modal |
| Related | simple-compute-shaders npm link (readme “See Also”) |

### 5.6 SEO / Social

Every HTML entrypoint:

- Unique `<title>` and meta description.
- `og:site_name` = `wgsl-plus`
- `og:url` absolute under `https://jsideris.github.io/wgsl-plus/…`
- `og:image` = absolute `social-card.png` (1200×630)
- `twitter:card` = `summary_large_image`
- Favicons + `site.webmanifest` (name: WGSL-Plus, start_url: `./`, display: standalone, theme colors from design tokens)
- `llms.txt` in `public/` so it is served next to `index.html` after deploy (relative URLs; Pages path is `https://jsideris.github.io/wgsl-plus/llms.txt`)

---

## 6. Technical Architecture

### 6.1 Vite multi-page config

```ts
// vite.config.ts (illustrative — Operator may adjust paths)
import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
	root: 'site',
	base: './',
	build: {
		rollupOptions: {
			input: {
				main: resolve(__dirname, 'site/index.html'),
				showcase: resolve(__dirname, 'site/showcase.html'),
				documentation: resolve(__dirname, 'site/documentation.html'),
				benchmarks: resolve(__dirname, 'site/benchmarks.html'),
			},
		},
		// Keep the site out of `dist/`. package.json `files` ships the entire `dist` tree to npm.
		outDir: '../dist-site',
		emptyOutDir: true,
	},
	resolve: {
		alias: {
			// String-only preprocessor. Do not alias the package root or `src/index.ts`
			// (those re-export `compile` / `advanced.link`, which import Node `fs`).
			'wgsl-plus-preprocess': resolve(__dirname, 'src/tools/preprocessing/preprocess-wgsl.ts'),
		},
	},
});
```

Also add `dist-site/` to `.gitignore` (alongside existing `dist/`). Update the library `build` so `tsc` still writes only to `dist/`; website output must never land under the published `dist` directory.

`package.json` scripts to add:

```json
{
  "scripts": {
    "site": "vite",
    "site:build": "node scripts/generate-llms-txt.js && vite build"
  }
}
```

Dev dependency: `vite` (pin a current stable major; Gearbox2D uses Vite 7.x as reference).

### 6.2 Markdown pipeline

Port or adapt Gearbox2D’s `site/utils/markdown.ts` capabilities needed for docs:

- Fenced code blocks with language class
- Headings, lists, tables, blockquotes (note/warning)
- Inline code, links (`.md` → `#hash`)
- HTML escaping

### 6.3 `llms.txt` generation

`scripts/generate-llms-txt.js`:

1. Write short `site/public/llms.txt` (project blurb + relative links such as `documentation.html#introduction`, `showcase.html`, `benchmarks.html`, and `llms-full.txt` — never origin-absolute `/llms.txt`).
2. Concatenate all `docs/*.md` (stable order from `structure.md`) into `site/public/llms-full.txt`.
3. Run as part of `site:build` (same pattern as Gearbox2D).

### 6.4 TypeScript

- `site/tsconfig.json` for DOM + ES modules.
- Prefer plain TS modules imported from HTML `type="module"` — no SPA router library.

### 6.5 Hosting & CI/CD

**Target host:** GitHub Pages from branch `gh-pages`, matching `package.json` homepage `https://jsideris.github.io/wgsl-plus/`.

**Workflow** `.github/workflows/site.yml` (Gearbox2D `ci.yml` site job, simplified — no native/WASM):

```yaml
name: Site

on:
  push:
    branches: [ master ]
  pull_request:
    branches: [ master ]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  test-and-build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
          cache: npm
      - run: npm ci
      - run: npm test
      - run: npm run build
      - run: npm run site:build
      - run: touch dist-site/.nojekyll
      - uses: actions/upload-artifact@v4
        if: github.ref == 'refs/heads/master' && github.event_name == 'push'
        with:
          name: site
          path: dist-site

  deploy:
    needs: test-and-build
    if: github.ref == 'refs/heads/master' && github.event_name == 'push'
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/download-artifact@v4
        with:
          name: site
          path: dist-site
      - name: Deploy to GitHub Pages
        uses: JamesIves/github-pages-deploy-action@v4
        with:
          folder: dist-site
          branch: gh-pages
```

Pull-request and `workflow_dispatch` test jobs keep `contents: read`. Only the `master` push deploy job receives `contents: write`.

Also ensure:

- Relative `base: './'` so Pages project sites and any reverse-proxy subpath work.
- `.nojekyll` present.
- Optional: add `site:build` to PR checks without deploy.

Library publish workflow (if added later) stays separate from the site job — do not couple npm publish to Pages deploy unless Operator explicitly wants that.

---

## 7. Visual Design System

### 7.1 Direction

**“Terminal shader bench”** — dark-leaning but not generic purple neon: charcoal / ink backgrounds, cool teal or amber accent for CTAs, sharp monospace for code, one distinctive display face for the **WGSL+** wordmark.

Avoid:

- Purple-on-white / purple-indigo gradient clichés
- Warm cream + terracotta serif brochure look
- Broadsheet hairline newspaper layouts
- Glow-heavy glassmorphism and pill spam

### 7.2 Tokens (CSS variables)

```css
:root {
	--bg-deep: #0e1218;
	--bg-panel: #161c26;
	--bg-elevated: #1c2430;
	--ink: #e7ecf3;
	--ink-muted: #9aa6b5;
	--accent: #2ec4b6;          /* teal */
	--accent-secondary: #f0a202; /* amber for warnings / metrics */
	--danger: #e4572e;
	--border: #2a3444;
	--code-bg: #0b0f14;
	--font-display: "Space Grotesk", "Avenir Next", sans-serif;
	--font-body: "Source Sans 3", "Segoe UI", sans-serif;
	--font-mono: "IBM Plex Mono", "Fira Code", ui-monospace, monospace;
	--radius: 6px;
	--nav-height: 3.5rem;
	--shadow-soft: 0 12px 40px rgba(0, 0, 0, 0.35);
}
```

Background atmosphere: subtle diagonal grid or soft radial gradient behind the hero code panes — not a flat fill. Hero media is the **live code demo** (full-bleed within the first viewport content column edge-to-edge under the nav), not a collage of cards.

### 7.3 Motion (2–3 intentional)

1. Hero demo output panel fade/slide when defines toggle.
2. Nav underline or accent bar transition on route change.
3. Benchmark bar/table row reveal on run complete.

Respect `prefers-reduced-motion: reduce`.

### 7.4 Accessibility & responsive

- WCAG AA contrast for text/accent on backgrounds.
- Focus visible on controls; demo toggles are real `<button>` / `<select>`.
- Skip link to main content.
- Breakpoints: mobile ≤768px (collapsible sidebars), tablet, desktop ≥1200px for side-by-side demo.
- Touch targets ≥44px on mobile nav toggles.
- `lang="en"` on all pages.

---

## 8. Acceptance Criteria (Operator Implementation Pass)

The site is **done** when all of the following hold:

### 8.1 Architecture

- [ ] Vite multi-page build with `base: './'` and four HTML entrypoints.
- [ ] Output lands in `dist-site` (outside published `dist/`) with `.nojekyll`.
- [ ] Browser bundle imports `preprocessWgsl` (or the `wgsl-plus-preprocess` alias) and never `src/index.ts` / `compile` / `advanced.link`.
- [ ] Homepage demo that shows `#include` links in memory before preprocess.
- [ ] No React/Vue/Svelte/Next; plain HTML + CSS + TS modules only.
- [ ] Relative asset URLs work from `https://jsideris.github.io/wgsl-plus/` and from a `file://` or nested proxy path smoke test.

### 8.2 Accuracy

- [ ] Every documented CLI flag and `CompileOptions` field matches `src/cli.ts` / `src/compile.ts`.
- [ ] Directive list matches §2.3; explicitly states absence of `#pragma` / `#error`.
- [ ] Include-once, inactive-branch, and cycle behaviors match tests.
- [ ] Output wrappers match `generateOutput` (ESM / CJS / TS).
- [ ] License/copyright/author/npm/GitHub metadata match repo files.
- [ ] No invented APIs.

### 8.3 Pages

- [ ] Homepage: brand-first hero, live preprocess demo, quick start, feature grid, nav.
- [ ] Documentation: all structure.md pages render; hash routing; mobile sidebar.
- [ ] Showcase: ≥ the twelve example intents in §5.3; hash deep links; copy code.
- [ ] Benchmarks: small/medium/large fixtures; cold vs warm; output byte overhead; methodology text on page.
- [ ] `llms.txt` + `llms-full.txt` published beside `index.html` and linked with relative or full Pages URLs (not origin-absolute `/llms.txt`).

### 8.4 Quality

- [ ] Lighthouse-ish sanity: no broken links in nav; images have alt; SEO tags present.
- [ ] Keyboard operable demos; reduced-motion respected.
- [ ] `npm test` and `npm run site:build` succeed in CI.
- [ ] Pages workflow deploys `gh-pages` on `master` push.

### 8.5 Gold-standard parity checklist (Gearbox2D → WGSL+)

| Gearbox2D | WGSL+ site |
| --- | --- |
| `site/` + Vite `base: './'` | Same |
| `documentation.html` + `docs/structure.md` | Same |
| `showcase.html` + categorized examples | Compiler/playground examples |
| `benchmarks.html` + scenarios | Preprocess/link throughput scenarios |
| `public/llms.txt` + generate script | Same |
| GitHub Actions → `gh-pages` | Same (Node-only) |
| Heavy WASM canvas machine demo | **Replace** with side-by-side shader preprocess demo |
| Physics competitor charts | Optional/omit; focus on self throughput |

---

## 9. Implementation Order (Recommended for Operator)

1. Scaffold Vite multi-page + design tokens + shared nav/footer.
2. Port markdown util; wire `documentation.html` + author markdown from this spec / readme.
3. Homepage hero + in-memory link then `preprocessWgsl` playground.
4. Showcase `browser-link.ts` helper + example fixtures from tests/readme.
5. Benchmarks fixtures + runners; optional Node bench script + measurements JSON.
6. `llms.txt` generation; SEO/PWA icons; social card.
7. GitHub Actions site workflow; verify Pages URL.
8. Acceptance pass against §8.

---

## 10. Copy Bank (Approved Facts Only)

**One-liner:**  
WGSL-Plus is a lightweight WGSL compiler with file linking, C-style preprocessing, and multi-format output for WebGPU shaders.

**Install:** `npm install -g wgsl-plus` or `npx wgsl-plus input.wgsl -o output.wgsl` (`-o` / `--output` is required)

**Programmatic:** `import { compile, advanced, WgslPlusError } from 'wgsl-plus'`

**Transforms:** at most one of minify, prettify, obfuscate per compile.

**License:** MIT © 2025 Joshua Sideris

---

## 11. Out of Scope Reminders

- Do not build Gearbox3D-style app chrome, account systems, or editor IDEs.
- Do not document `#pragma once` as a directive — include-once is **automatic** in the linker.
- Do not claim full WGSL validation/typechecking.
- Do not force-push or rewrite published site history in destructive ways during iteration; prefer forward deploys.

---

*End of specification. Operator should treat `src/` and `tests/` as the final authority if the library advances past version 1.1.0 — update this spec’s version table and API sections before implementing against newer APIs.*
