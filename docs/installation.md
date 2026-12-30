# Installation

`wgsl-plus` is published on npm at version **1.1.0** (`package.json`). You can install it globally for the `wgsl-plus` CLI, invoke it on demand with `npx`, or add it to a project for programmatic compilation and npm scripts.

## Global CLI Installation

Install globally to make the `wgsl-plus` command available on your `PATH`:

```bash
npm install -g wgsl-plus
```

## One-Off Execution with `npx`

Run the compiler without installing it globally:

```bash
npx wgsl-plus input.wgsl -o output.wgsl
```

The CLI requires `-o` / `--output <path>` (ending in `.wgsl`, `.js`, or `.ts`). For `.js` outputs, `--export-type` defaults to `esm` (`esm` or `commonjs`). On success, the CLI exits with status code `0`; on error, it prints `Error: <message>` to `stderr` and exits with status code `1`.

## Project-Local Installation

Install as a project dependency or development dependency for programmatic usage or build scripts:

```bash
npm install wgsl-plus
```

```bash
npm install --save-dev wgsl-plus
```

## Runtime Environment & Dependencies

- **Node.js required:** The CLI binary (`wgsl-plus`), `compile()`, and `advanced.link()` rely on Node.js built-in `fs` and `path` modules for reading `.wgsl` files, resolving `#include` paths, checking symlinks/hard links, and writing output files.
- **Runtime dependencies:** `wgsl-plus` has a single runtime dependency: `commander` (`^13.1.0`).

> [!NOTE]
> The package entrypoint (`src/index.ts`, built to `dist/index.js`) re-exports Node file-system modules (`compile` and `advanced.link`), so importing `wgsl-plus` directly targets Node.js environments. `advanced.preprocess(code)` itself operates purely on in-memory WGSL strings with no disk I/O.

> [!NOTE]
> Package metadata in `package.json` is version **1.1.0**. For details on the current CLI `--version` string, see [Notes & Limitations](limitations.md).

## Quick Verification

### CLI Verification

```bash
wgsl-plus input.wgsl -o output.wgsl
wgsl-plus a.wgsl b.wgsl -o output.js --export-type esm
```

### Programmatic Verification

```ts
import { compile } from 'wgsl-plus';

const { code } = compile({
  input: 'shaders/main.wgsl',
  format: 'wgsl',
});
```

## Building from Source (Contributors)

Clone the repository, install dependencies, compile TypeScript to `dist/`, link the CLI locally, and run the test suite:

```bash
git clone https://github.com/JSideris/wgsl-plus.git
cd wgsl-plus
npm install
npm run build
npm link
npm test
wgsl-plus --help
```

Running `npm run build` compiles the library and CLI entrypoints into `dist/`:

- `dist/index.js` — Main library bundle (`main` and `exports`)
- `dist/index.d.ts` — TypeScript declarations (`types`)
- `dist/cli.js` — Executable CLI binary (`bin.wgsl-plus`)

## Next Steps

- [Introduction](introduction.md) — Overview of WGSL+ features and the nine-step compile pipeline.
- [Preprocessor Directives](preprocessor-directives.md) — Learn `#define`, `#if`, `#ifdef`, and `defined()`.
- [CLI & Programmatic API Reference](cli-and-api.md) — Inspect every CLI option and exported TypeScript symbol.
- [Notes & Limitations](limitations.md) — Known caveats, version notes, and license details.
