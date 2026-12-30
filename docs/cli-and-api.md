# CLI & Programmatic API Reference

This reference documents the exact `wgsl-plus` **v1.1.0** CLI (`src/cli.ts`) and programmatic TypeScript/JavaScript API (`src/index.ts`).

> [!NOTE]
> The published package version in `package.json` is **`1.1.0`**. In `src/cli.ts`, the hardcoded CLI version string is currently `1.0.1`, so `wgsl-plus --version` prints `1.0.1`. See [Notes & Limitations](limitations.md) for details.

## Command-Line Interface (`wgsl-plus`)

### Syntax

```bash
wgsl-plus <importFiles...> -o <outputFile> [options]
```

- `<importFiles...>`: One or more `.wgsl` input file paths (linked in argument order).

### Flags

| Flag | Required | Default | Description |
| --- | --- | --- | --- |
| `-o, --output <path>` | Yes | — | Output file path. Extension must be `.wgsl`, `.js`, or `.ts`. |
| `-t, --export-type <type>` | No | `esm` (for `.js`) | Export style for `.js` outputs: `esm` or `commonjs`. Rejected on `.wgsl` and `.ts`. |
| `-b, --obfuscate` | No | `false` | Obfuscate declared identifiers (mutually exclusive with `-m` and `-p`). |
| `-m, --minify` | No | `false` | Minify the output (mutually exclusive with `-b` and `-p`). |
| `-p, --prettify` | No | `false` | Prettify the output (mutually exclusive with `-b` and `-m`). |
| `-V, --version` | No | — | Print CLI version (`1.0.1` in `src/cli.ts`; see [Notes & Limitations](limitations.md)). |
| `-h, --help` | No | — | Print CLI usage, examples, and notes. |

### Exit Behavior

- On compilation or validation errors inside the CLI action, `wgsl-plus` prints `Error: <message>` to `stderr` (`console.error`) and exits with status code `1` (`process.exit(1)`).
- Missing required arguments or `-o` / `--output` exit non-zero via Commander.

### CLI Examples

```bash
npx wgsl-plus input.wgsl -o output.wgsl
npx wgsl-plus a.wgsl b.wgsl -o output.js --export-type esm
npx wgsl-plus input.wgsl -o output.wgsl --obfuscate
```

## Programmatic API (`wgsl-plus`)

All public symbols are exported from `src/index.ts`:

- **Runtime value exports:** `compile`, `advanced`, `WgslPlusError`
- **TypeScript type exports:** `CompileOptions`, `CompileResult`, `ExportType`, `OutputFormat`, `AdvancedApi`, `WgslPlusErrorLocation`

```ts
import {
  compile,
  advanced,
  WgslPlusError,
  type CompileOptions,
  type CompileResult,
  type ExportType,
  type OutputFormat,
  type AdvancedApi,
  type WgslPlusErrorLocation,
} from 'wgsl-plus';
```

### `compile(options: CompileOptions): CompileResult`

Runs the full WGSL+ compilation pipeline: validates inputs, checks overwrite safety, links `#include`s, preprocesses macros and conditionals, strips `#binding`/`#entrypoint` (unless obfuscating), applies an optional transform, and formats output.

```ts
export type ExportType = 'esm' | 'commonjs';
export type OutputFormat = 'wgsl' | 'js' | 'ts';

export interface CompileOptions {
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

export interface CompileResult {
  /** Generated source (raw WGSL, or a JS/TS wrapper string). */
  code: string;
  /** Absolute path written when `output` was provided. */
  outputPath?: string;
}
```

#### Option Defaults & Validation Rules

| Option | Default | Validation & Error Behavior |
| --- | --- | --- |
| `input` | Required | Accepts `string` or `string[]`. Empty array throws `At least one input file is required`. Missing file throws `Import file not found: <file>`. Non-`.wgsl` extension throws `Import file must be .wgsl: <file>`. |
| `output` | `undefined` (in-memory) | Must end in `.wgsl`, `.js`, or `.ts` (else throws `Output file must be .wgsl, .js, or .ts: <output>`). Overrides `format`. Refuses to overwrite any input or transitively `#include`d file (throws `Output file cannot be one of the import or included files: <output>`). |
| `format` | `'wgsl'` | Used only when `output` is omitted. One of `'wgsl' | 'js' | 'ts'`. |
| `exportType` | `'esm'` (for `.js`) | Valid only for `.js` / `format: 'js'` (`'esm' | 'commonjs'`). Invalid value throws `Invalid export type: <val>. Must be 'esm' or 'commonjs'`. Providing `exportType` for `.wgsl` or `.ts` throws `Export type should not be specified for non-js outputs`. |
| `minify`, `prettify`, `obfuscate` | `false` | Mutually exclusive. Enabling more than one throws `Only one of obfuscate, minify, prettify can be used`. |

#### `compile()` Usage Examples

```ts
import { compile } from 'wgsl-plus';

// In-memory compilation to raw WGSL
const { code } = compile({
  input: 'shaders/main.wgsl',
});

// In-memory compilation to CommonJS module string
const cjs = compile({
  input: 'shaders/main.wgsl',
  format: 'js',
  exportType: 'commonjs',
  minify: true,
});

// Multi-file compilation written to disk as TypeScript
const result = compile({
  input: ['shaders/shared.wgsl', 'shaders/main.wgsl'],
  output: 'dist/main-shader.ts',
});
// result.outputPath -> resolved absolute path to dist/main-shader.ts
```

### `advanced: AdvancedApi`

Lower-level building blocks for callers that need individual stages without the full `compile()` flow:

```ts
export interface AdvancedApi {
  /** Preprocess WGSL source: macros, undef, and conditional compilation. */
  preprocess(code: string): string;
  /** Link WGSL files, recursively resolving `#include` directives. */
  link(importFiles: string[]): string;
}
```

- **`advanced.preprocess(code: string): string`**
  - Runs C-style preprocessing on an already-linked WGSL string.
  - Throws `WgslPlusError` (`Unexpected #include directive (includes must be resolved during linking)`) if an active `#include` directive remains.
  - Preserves `#binding` and `#entrypoint` lines (does not strip them and does not run `minify`, `prettify`, or `obfuscate`).
- **`advanced.link(importFiles: string[]): string`**
  - Recursively resolves `#include` directives from `.wgsl` file paths on disk using Node.js `fs` and `path`, with automatic include-once, inactive-branch awareness, and cycle/missing-file errors.
  - Leaves non-include directives intact so you can pass the result to `advanced.preprocess()`.

```ts
import { advanced } from 'wgsl-plus';

const linked = advanced.link(['shaders/main.wgsl']);
const preprocessed = advanced.preprocess(linked);
```

### `WgslPlusError` & `WgslPlusErrorLocation`

`WgslPlusError` is an `Error` subclass with optional `file`, `line`, and `column` properties (1-based) and formatted `<file>:<line>:<column>: <message>` prefixes. See [Error & Line Mapping](error-line-mapping.md#wgslpluserror) for the full specification and diagnostic examples.

## Related Pages

- [Installation](installation.md)
- [Multi-Format Output](multi-format-output.md)
- [Minify, Prettify & Obfuscate](transforms.md)
- [Error & Line Mapping](error-line-mapping.md#wgslpluserror)
- [Include Linker & Include-Once Guards](include-linker.md)
- [Notes & Limitations](limitations.md)
