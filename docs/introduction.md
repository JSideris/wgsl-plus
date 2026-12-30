# Introduction

`wgsl-plus` (**v1.1.0**, MIT License, Copyright (c) 2025 Joshua Sideris) is a lightweight WebGPU Shading Language (WGSL) compiler with recursive file linking, C-style preprocessing, optional code transforms, and multi-format output.

Standard WGSL does not provide `#include` directives, macro expansion, or conditional compilation out of the box. WGSL+ extends `.wgsl` source files with a deterministic preprocessing and linking pipeline so you can compose modular shader libraries, generate feature variants, and emit ready-to-use `.wgsl`, `.js`, or `.ts` modules.

## What WGSL+ Adds to WGSL

- **File linking (`#include`):** Recursively resolves relative `#include "path.wgsl"` directives with automatic include-once guards, path canonicalization, inactive-branch awareness, and circular dependency detection.
- **C-style preprocessing:** Supports object-like and function-like macros (`#define`, `#undef`) and conditional compilation (`#if`, `#ifdef`, `#ifndef`, `#elif`, `#else`, `#endif`, and `defined()`).
- **Optional transforms (mutually exclusive):** Post-process linked and preprocessed shaders with `minify`, `prettify`, or `obfuscate` (with `#binding` and `#entrypoint` preservation during obfuscation).
- **Multi-format output:** Emit raw `.wgsl`, JavaScript (`.js`, ESM `export default` or CommonJS `module.exports`), or TypeScript (`.ts`, `export default`) with template-literal escaping.
- **Source-mapped diagnostics:** `WgslPlusError` reports the original `file`, 1-based `line`, and `column` across recursive includes, stripped conditional blocks, and blank-line cleanup.
- **Dual interface:** Use the `wgsl-plus` CLI binary for build scripts or import the programmatic TypeScript/JavaScript API (`compile`, `advanced`, `WgslPlusError`).

## Compilation Pipeline

Calling `compile(options)` executes a deterministic nine-step pipeline (defined in `src/compile.ts`):

1. **Validate inputs:** Normalizes `input` (`string | string[]`), requires at least one file, and verifies each entry exists on disk and has a `.wgsl` extension.
2. **Validate transforms:** Enforces that at most one of `minify`, `prettify`, or `obfuscate` is enabled.
3. **Resolve format and `exportType`:** Derives the output format from the `output` file extension (`.wgsl`, `.js`, `.ts`) when `output` is provided, or from `format` (default `'wgsl'`) for in-memory compilation. For `'js'`, `exportType` defaults to `'esm'` (`'esm' | 'commonjs'`); specifying `exportType` for `.wgsl` or `.ts` throws an error.
4. **Overwrite protection (when `output` is set):** Unconditionally collects all top-level inputs and transitive `#include` targets via `collectLinkedSources` (including targets inside inactive conditional branches) and refuses to overwrite any matching path, symlink target, or hard-linked inode.
5. **Link (`linkWithOrigins`):** Recursively expands active `#include` directives with automatic include-once while tracking per-line `SourceOrigin` metadata.
6. **Preprocess (`preprocessWgslWithOrigins`):** Evaluates conditional directives, expands macros in code (leaving comments and strings verbatim), collapses consecutive blank lines, removes trailing empty lines, and propagates `SourceOrigin` entries (marking macro-expanded lines with `columnsUnmapped: true`).
7. **Strip shader configuration directives:** Removes `#binding` and `#entrypoint` lines unless `obfuscate` is enabled (when enabled, the obfuscator consumes them).
8. **Optional transform:** Applies at most one of `prettify`, `minify`, or `obfuscate`.
9. **Emit (`generateOutput`):** Returns raw WGSL or wraps the shader in a template literal with escaped backslashes, backticks, and `${` sequences. When `output` is set, `compile()` creates parent directories recursively, writes the file, and returns `{ code, outputPath }` (with `outputPath` resolved to an absolute path); otherwise it returns `{ code }` in memory.

## Quick Example

A WGSL+ shader using `#include`, `#define`, and `#ifdef`:

```wgsl
#include "lighting_common.wgsl"
#define ENABLE_FOG

struct FragmentOut {
  @location(0) color: vec4<f32>,
};

@fragment
fn fs_main(@location(0) base_color: vec3<f32>) -> FragmentOut {
  #ifdef ENABLE_FOG
    let final_rgb = apply_fog(base_color);
  #else
    let final_rgb = base_color;
  #endif
  return FragmentOut(vec4<f32>(final_rgb, 1.0));
}
```

Compile it programmatically in Node.js:

```ts
import { compile } from 'wgsl-plus';

const { code } = compile({
  input: 'shaders/main.wgsl',
  format: 'wgsl',
});
```

## Where to Go Next

- [Installation](installation.md) — Install `wgsl-plus` globally, via `npx`, or locally, or build from source.
- [Preprocessor Directives](preprocessor-directives.md) — Full directive reference, `#if` expression rules, and verified examples.
- [Include Linker & Include-Once Guards](include-linker.md) — Recursive includes, diamond graphs, cycle detection, and overwrite protection.
- [Multi-Format Output](multi-format-output.md) — `.wgsl`, `.js` (ESM/CommonJS), and `.ts` templates and escaping rules.
- [Minify, Prettify & Obfuscate](transforms.md) — Post-preprocessing transforms, `#binding`, and `#entrypoint`.
- [Error & Line Mapping](error-line-mapping.md) — `WgslPlusError` structure and `SourceOrigin` tracking.
- [CLI & Programmatic API Reference](cli-and-api.md) — Exact CLI flags and TypeScript/JavaScript exports.
- [Examples & Interactive Playground](showcase.html) — Run live WGSL+ examples directly in the browser.
