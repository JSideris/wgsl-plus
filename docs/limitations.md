# Notes & Limitations

This page documents known limitations, behavioral caveats, version details, and project metadata for `wgsl-plus` (**v1.1.0**).

## Preprocessor & Language Limitations

- **Line-leading directives only:** Preprocessor directives must appear at the beginning of a line (with optional leading whitespace before `#`, outside `//` and nested `/* ... */` comments). A `#...` appearing on the same line after a closing `*/` of an open multi-line block comment is not treated as a directive.
- **Textual macro expansion:** Macros are textually expanded before further compilation, similar to the C preprocessor. Shader-body expansion enforces a `MAX_ITERATIONS = 100` guard, while `#if` / `#elif` expression expansion enforces recursion "blue paint" protection and a `MAX_EXPANDED_LENGTH = 65536` character cap.
- **Pre-compilation execution:** The preprocessor runs before any shader compilation, ensuring that only active code paths are emitted.
- **No `#pragma` or `#error` directives:** Unlike C, WGSL-Plus does not support `#pragma` (including `#pragma once`) or `#error`. Using them in an active branch throws `Unknown directive: #pragma` or `Unknown directive: #error`. Include-once is handled automatically by the linker.
- **No string literals in `#if` / `#elif`:** String literals (`"..."`, `'...'`, `` `...` ``) are disallowed in conditional expressions, both directly and via macro expansion.

## Transform Caveats

- **Prettifier whitespace nuances:** The prettifier is currently the only component failing about 5 non-critical test cases related to whitespace nuances. Review formatted output when exact whitespace layout is critical.
- **Obfuscator vector swizzle collision:** Vector swizzling poses challenges for the obfuscator — struct member names matching any of the >4,000 (4,680) 1–4 character combinations of `x, y, z, w, r, g, b, a` (such as `yz`, `xyz`, or `rba`) are intentionally not renamed to avoid breaking WGSL vector swizzles.

## Shader Validation Scope

WGSL-Plus does not scan for most WGSL syntax, semantic, or type errors. It reports linker errors, preprocessor errors, and unexpected characters detected by its tokenizer (when running `minify`, `prettify`, or `obfuscate`). Full WGSL validation happens in the target WebGPU runtime or shader compiler.

## CLI Version Skew

> [!WARNING]
> **`package.json` is at version `1.1.0`, while `src/cli.ts` currently hardcodes `const VERSION = '1.0.1'`.** Running `wgsl-plus --version` (`-V`) therefore prints `1.0.1` even when `wgsl-plus@1.1.0` is installed. Treat `package.json` (`1.1.0`) as the authoritative package version.

## Node.js vs Browser Environment Boundary

The CLI (`src/cli.ts`), `compile()` (`src/compile.ts`), `advanced.link()` (`src/tools/link.ts`), `generateOutput` (`src/tools/generate-output.ts`), `src/index.ts`, and `src/advanced.ts` depend on Node.js `fs` and `path` modules and are **Node-only** APIs. Browser bundles cannot execute the CLI or filesystem linker directly; only the string-only preprocessor (`src/tools/preprocessing/preprocess-wgsl.ts`) is free of Node `fs` and `path` imports.

## License, Attribution & Contributing

- **License:** [MIT License](https://github.com/JSideris/wgsl-plus/blob/master/LICENSE), Copyright (c) 2025 Joshua Sideris.
- **Repository:** [github.com/JSideris/wgsl-plus](https://github.com/JSideris/wgsl-plus)
- **Issues:** [github.com/JSideris/wgsl-plus/issues](https://github.com/JSideris/wgsl-plus/issues)
- **npm Package:** [npmjs.com/package/wgsl-plus](https://www.npmjs.com/package/wgsl-plus)
- **Contributors:** See the [GitHub Contributors Graph](https://github.com/JSideris/wgsl-plus/graphs/contributors).
- **Contributing:** Pull requests are welcome, but please ask permission before changing the usage significantly.

### Citation

This repository does not currently include a `CITATION.cff` file or DOI. If you reference `wgsl-plus` in documentation or academic work, you may use the following BibTeX entry:

```bibtex
@software{sideris2025wgslplus,
  author  = {Joshua Sideris},
  title   = {wgsl-plus},
  version = {1.1.0},
  year    = {2025},
  url     = {https://github.com/JSideris/wgsl-plus}
}
```

### Third-Party Attribution

- **`commander`** (MIT License) — CLI argument and option parsing in the `wgsl-plus` Node.js CLI.
- **`Vite`** (MIT License) — Static multi-page bundler used to build the project website.
- **Syntax highlighting** — Custom repository-authored tokenizer (`site/utils/highlight.ts`, MIT License) with zero external runtime syntax-highlighting dependencies.
- **Typography** — CSS font stacks (`Space Grotesk`, `Source Sans 3`, and `IBM Plex Mono` with local system fallbacks) served with zero external font CDN requests.
- **Icons & social card** — Repository-authored vector and raster brand assets (`site/public/favicon.svg`, `favicon.ico`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, and `social-card.png`, MIT License).

## See Also

Try [Simple Compute Shaders](https://www.npmjs.com/package/simple-compute-shaders) (`simple-compute-shaders`) for a streamlined experience building pipelines for compute shaders and 2D fragment shaders.

## Related Pages

- [Preprocessor Directives](preprocessor-directives.md)
- [Minify, Prettify & Obfuscate](transforms.md)
- [Error & Line Mapping](error-line-mapping.md)
- [CLI & Programmatic API Reference](cli-and-api.md)
