# Error & Line Mapping

WGSL+ tracks original file paths and 1-based line numbers across file linking, conditional stripping, blank-line cleanup, and optional transforms so diagnostics point back to the source line you authored rather than an offset in a flattened intermediate buffer.

## WgslPlusError

Pipeline failures in linking, preprocessing, and tokenization throw `WgslPlusError` (`src/error.ts`), an `Error` subclass exported from the package root:

```ts
export type WgslPlusErrorLocation = {
  file?: string;
  line?: number;
  column?: number;
};

export class WgslPlusError extends Error {
  file?: string;
  line?: number;
  column?: number;
}
```

- `name` is always `'WgslPlusError'`.
- `file` is the absolute file path when the error originated from a linked file, or `undefined` for standalone string calls (`advanced.preprocess(code)`).
- `line` and `column` are **1-based** when present.

### Message Prefix Formatting

`formatSourceLocation` prepends available location fields to `err.message`:

| Available Fields | Formatted `err.message` |
| --- | --- |
| `file`, `line`, `column` | `<file>:<line>:<column>: <message>` |
| `file`, `line` | `<file>:<line>: <message>` |
| `file`, `column` | `<file>:<column>: <message>` |
| `file` only | `<file>: <message>` |
| `line`, `column` | `<line>:<column>: <message>` |
| `line` only | `<line>: <message>` |
| `column` only | `<column>: <message>` |
| None | `<message>` |

## `SourceOrigin` Tracking Across Pipeline Stages

Internally (`src/source-origin.ts`), every line in the active shader buffer carries a parallel `SourceOrigin` record:

```ts
export type SourceOrigin = {
  file?: string;
  line: number;
  columnsUnmapped?: boolean;
};
```

How origins flow through each stage:

1. **Unified newline handling (`splitLines` & `offsetToLineColumn`):** `\r\n` (CRLF), `\n` (LF), and bare `\r` (CR) all count as a single line break across the linker, preprocessor, and tokenizer without double-counting CRLF.
2. **Linking (`linkWithOrigins`):** Every emitted line retains `{ file: absolutePath, line: lineNumber }`. Nested `#include`s, skipped include-once duplicates, inactive-branch skips, and multi-entry inputs (`compile({ input: [first, second] })`) keep their exact original file and line numbers.
3. **Preprocessing & directive stripping (`preprocessWgslWithOrigins` & `removeBindingDirectives`):** Stripping `#if` / `#ifdef` blocks, collapsing consecutive blank lines, trimming trailing empty lines, and removing `#binding` / `#entrypoint` lines (when `obfuscate` is not enabled) update the `origins` array in lockstep with the surviving lines, preserving exact 1-to-1 `file`, `line`, and `column` alignment.
4. **Macro expansion (`columnsUnmapped: true`):** When a line's text changes during macro expansion (`expandedLine !== line`), `processConditionals` marks that line's `SourceOrigin` with `columnsUnmapped: true`. If a downstream transform (`minify`, `prettify`, or `obfuscate`) hits a tokenizer error on that line, `resolveOrigin` preserves the accurate `file` and `line` while intentionally omitting `column` (`err.column === undefined`) rather than reporting a shifted post-expansion column.

## Verified Diagnostic Examples

All examples below match the automated test suite (`tests/error-locations.test.ts` and `tests/directive-errors.test.ts`):

### 1. Missing `#include`

```wgsl
fn before() {}
#include "missing.wgsl"
fn after() {}
```

- `err.file`: absolute path to `root.wgsl`
- `err.line`: `2`
- `err.message`: `<root.wgsl>:2: Linked file not found: missing.wgsl in <root.wgsl>`

### 2. Circular `#include`

`a.wgsl` includes `b.wgsl`, and line 3 of `b.wgsl` includes `a.wgsl`:

- `err.file`: absolute path to `b.wgsl`
- `err.line`: `3`
- `err.message`: `<b.wgsl>:3: Circular dependency detected: a.wgsl -> b.wgsl -> a.wgsl`

### 3. Standalone `advanced.preprocess` Unmatched `#if`

```wgsl
fn ok() {}
#if 1
fn kept() {}
```

- `err.file`: `undefined`
- `err.line`: `2`
- `err.message`: `2: Unmatched #if, #ifdef, or #ifndef`

### 4. Malformed `#if` Inside an Included File

Line 2 of `helper.wgsl` contains `#if (1 + 2`:

- `err.file`: absolute path to `helper.wgsl`
- `err.line`: `2`
- `err.message`: `<helper.wgsl>:2: Malformed preprocessor expression: "(1 + 2" ...`

### 5. Unknown Directives in Active Branches

- `#pragma once` → `Unknown directive: #pragma`
- `#error boom` → `Unknown directive: #error`
- `#defien BROKEN 1` → `Unknown directive: #defien`

Each throws `WgslPlusError` with the original `file` and 1-based `line`.

### 6. Tokenizer Error: Stripped `#if 0` vs Macro-Expanded Line

In `helper.wgsl`, lines 1–5 are stripped by `#if 0 ... #endif`, line 6 is `fn ok() {}`, and line 7 is `let bad = #broken;`:

- Compiling with `minify: true` reports `err.file === helper`, `err.line === 7`, `err.column === 11`, message containing `Unexpected character: #`.

By contrast, when `helper.wgsl` expands a macro on line 2:

```wgsl
#define WIDTH 800
let x = WIDTH; $
```

- Compiling with `minify: true`, `prettify: true`, or `obfuscate: true` reports `err.file === helper`, `err.line === 2`, and `err.column === undefined` (`columnsUnmapped: true`), with message containing `Unexpected character: $`.

### 7. Macro Arity Mismatch Inside `#define`

```wgsl
#define ADD(a, b) a + b
#define BAD ADD(1)
```

- `err.file`: absolute path to `helper.wgsl`
- `err.line`: `2`
- `err.message`: `<helper.wgsl>:2: Macro ADD expects 2 arguments, got 1`

## Safe Failure When Writing to Disk

> [!NOTE]
> `compile({ input, output })` runs input validation, overwrite checks, linking, preprocessing, and any transform **before** creating output directories or writing the `output` file. If any `WgslPlusError` or validation error is thrown, no output file is created or modified.

## Handling `WgslPlusError` Programmatically

```ts
import { compile, WgslPlusError } from 'wgsl-plus';

try {
  const { code } = compile({
    input: 'shaders/main.wgsl',
    minify: true,
  });
  console.log(code);
} catch (err) {
  if (err instanceof WgslPlusError) {
    console.error('WGSL+ diagnostic:', {
      file: err.file,
      line: err.line,
      column: err.column,
      message: err.message,
    });
  } else {
    throw err;
  }
}
```

## Related Pages

- [Preprocessor Directives](preprocessor-directives.md)
- [Include Linker & Include-Once Guards](include-linker.md)
- [Minify, Prettify & Obfuscate](transforms.md)
- [CLI & Programmatic API Reference](cli-and-api.md)
- [Notes & Limitations](limitations.md)
