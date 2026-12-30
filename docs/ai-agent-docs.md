# AI-Agent Docs / llms.txt

The `wgsl-plus` (**v1.1.0**) documentation site publishes machine-readable plain-text bundles designed for AI coding agents, IDE assistants, and automated documentation ingestion.

## Agent Entrypoints

Use the project-relative links below when fetching from the site root:

- [`llms.txt`](llms.txt) — Concise index containing project metadata (`wgsl-plus` v1.1.0, MIT license, GitHub repository, npm package), relative site page links, and the ordered documentation table of contents.
- [`llms-full.txt`](llms-full.txt) — Single-file concatenated documentation bundle assembling all published documentation pages in `docs/structure.md` order for single-fetch LLM context loading.

### Canonical GitHub Pages URLs

When fetching from outside the site, use the full GitHub Pages project URLs:

- `https://jsideris.github.io/wgsl-plus/llms.txt`
- `https://jsideris.github.io/wgsl-plus/llms-full.txt`

> [!WARNING]
> Do **not** request origin-absolute `/llms.txt` or `/llms-full.txt` on GitHub Pages project hosting (`https://jsideris.github.io/wgsl-plus/`). Origin-absolute paths resolve to the root user domain (`https://jsideris.github.io/llms.txt`) instead of the `/wgsl-plus/` project subpath and will return 404. Always resolve relative to the site root (`llms.txt` / `llms-full.txt`) or use the canonical URLs above.

## How These Files Are Generated

Both files are generated automatically during `npm run site:build` by `scripts/generate-llms-txt.js`. The script reads package metadata from `package.json` and the ordered documentation table of contents from `docs/structure.md`, then emits `llms.txt` and `llms-full.txt` alongside `index.html` in the site build output.

## Site Map

| Page / Asset | Description |
| --- | --- |
| [`index.html`](index.html) | Homepage with live preprocessing demo, quick start, and feature overview |
| [`documentation.html`](documentation.html) | Hash-routed documentation viewer (defaults to `#introduction`) |
| [`showcase.html`](showcase.html) | Examples and interactive browser playground |
| [`benchmarks.html`](benchmarks.html) | Reproducible compile, link, and preprocess benchmarks |
| [`llms.txt`](llms.txt) | Compact agent index |
| [`llms-full.txt`](llms-full.txt) | Full concatenated documentation bundle |

## Documentation Index

The published documentation is organized into three sections matching `docs/structure.md`:

### Getting Started

- [Introduction](introduction.md)
- [Installation](installation.md)
- [AI-Agent Docs / llms.txt](ai-agent-docs.md)

### Language & Pipeline

- [Preprocessor Directives](preprocessor-directives.md)
- [Include Linker & Include-Once Guards](include-linker.md)
- [Multi-Format Output](multi-format-output.md)
- [Minify, Prettify & Obfuscate](transforms.md)
- [Error & Line Mapping](error-line-mapping.md)

### Reference

- [CLI & Programmatic API Reference](cli-and-api.md)
- [Notes & Limitations](limitations.md)
