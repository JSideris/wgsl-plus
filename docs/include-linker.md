# Include Linker & Include-Once Guards

WGSL+ resolves `#include` directives in a dedicated linking pass (`src/tools/link.ts`) before macro expansion and optional transforms run.

## `#include` Syntax & Relative Path Resolution

Write `#include "path.wgsl"` at the beginning of a line (optional leading whitespace before `#`, outside `//` and nested `/* ... */` comments; trailing `//` comments on the directive line are stripped):

```wgsl
#include "common/math.wgsl"
#include "../shared/lighting.wgsl"
```

- **Directory-relative resolution:** Each include path resolves relative to the directory of the **including** file via `path.resolve(path.dirname(fromFile), normalizedInclude)`.
- **Path canonicalization:** Equivalent relative spellings (`common.wgsl`, `./common.wgsl`, `sub/../common.wgsl`) and separator styles (`../common.wgsl` vs `..\common.wgsl`) normalize to the same canonical absolute path key before include-once deduplication and cycle checks.

## Recursive Resolution & Multi-Entry Linking

- **Depth-first expansion:** Each active `#include` line is replaced in place by the recursively linked contents of the target file.
- **Multiple entry files:** Passing multiple top-level files (`compile({ input: ['a.wgsl', 'b.wgsl'] })` or `advanced.link(['a.wgsl', 'b.wgsl'])`) links them in argument order within a single shared include-once context.
- **Preservation of non-include directives:** Directives other than `#include` (`#define`, `#undef`, `#if`, `#ifdef`, `#ifndef`, `#elif`, `#else`, `#endif`, `#binding`, `#entrypoint`) remain in the linked output so the subsequent preprocessing stage can expand macros and strip inactive branches.

## Automatic Include-Once on Active Branches

Include-once is automatic — you do **not** need `#pragma once` (which is not supported). Whenever a file is expanded inside an active conditional branch, its canonical absolute path is recorded in the linker's `included` set and any subsequent active `#include` of that file is skipped.

### Diamond Include Graph Example

Consider four files where both `a.wgsl` and `b.wgsl` include `common.wgsl`:

`common.wgsl`:

```wgsl
fn shared_helper(x: f32) -> f32 {
  return x * 2.0;
}
```

`a.wgsl`:

```wgsl
#include "common.wgsl"
fn stage_a(x: f32) -> f32 {
  return shared_helper(x) + 1.0;
}
```

`b.wgsl`:

```wgsl
#include "common.wgsl"
fn stage_b(x: f32) -> f32 {
  return shared_helper(x) + 2.0;
}
```

`main.wgsl`:

```wgsl
#include "a.wgsl"
#include "b.wgsl"

@fragment
fn fs_main() -> @location(0) vec4<f32> {
  let v = stage_a(1.0) + stage_b(1.0);
  return vec4<f32>(v, 0.0, 0.0, 1.0);
}
```

Linking `main.wgsl` emits `common.wgsl` **exactly once** in first-seen order: `common.wgsl` → `a.wgsl` → `b.wgsl` → `main.wgsl`.

- **Linear scaling:** Deep repeated or double-include chains stay linear (`O(N)`) instead of expanding exponentially.
- **Multi-entry deduplication:** If a second top-level entry file in `input: ['a.wgsl', 'b.wgsl']` was already included by `a.wgsl`, it is not emitted a second time.

## Inactive Conditional Branch Semantics

While walking files, the linker maintains a shadow macro table and conditional stack (`#define`, `#undef`, `#ifdef`, `#ifndef`, `#if`, `#elif`, `#else`, `#endif`):

- **Inactive `#include`s are skipped without marking:** An `#include` inside an inactive branch (`#if 0`, false `#ifdef`/`#ifndef`/`#elif`/`#else`, or nested inside a false outer conditional) is **not** expanded and does **not** add the target to the `included` set.
- **Later active copies still emit:** Because inactive includes do not mark the file as included, a later active `#include "common.wgsl"` (or the active branch of an `#if` / `#else` pair that both include `"common.wgsl"`) emits `common.wgsl` once:

```wgsl
#if 0
  #include "common.wgsl"
#endif

#include "common.wgsl"
```

- **Cross-file `#define` propagation:** `#define` directives inside an included file update the linker's shadow macro table and can activate subsequent conditional `#include` directives:

```wgsl
#include "defs.wgsl" // defines NEED_COMMON
#ifdef NEED_COMMON
  #include "common.wgsl"
#endif
```

- **Conditional errors during linking:** Unmatched `#if`/`#ifdef`/`#ifndef` or structural conditional errors (`#elif`, `#else`, or `#endif` without a matching `#if`) throw a `WgslPlusError` with the original file and 1-based line number.

## Cycle Detection

The linker tracks the active inclusion stack (`processing` / `processingStack`). Re-entering any file currently on the stack — whether an indirect cycle (`a.wgsl` → `b.wgsl` → `a.wgsl`) or a direct self-include (`a.wgsl` → `a.wgsl`) — throws a `WgslPlusError`:

- **Message:** `Circular dependency detected: a.wgsl -> b.wgsl -> a.wgsl` (file basenames along the cycle chain)
- **`err.file`:** Absolute path of the file containing the offending `#include`
- **`err.line`:** 1-based line number of that `#include`

## Missing Files

- **Missing active `#include`:** Throws a `WgslPlusError` with message `Linked file not found: <includePath> in <includingAbsolutePath>`, with `err.file` set to the including file's absolute path and `err.line` set to the 1-based line of the `#include`.
- **Missing top-level entry:** `advanced.link(['missing.wgsl'])` throws a `WgslPlusError` with `File not found: <absolutePath>`. `compile({ input: 'missing.wgsl' })` validates inputs upfront and throws `Import file not found: <file>`.

## Overwrite Protection in `compile()`

When `compile({ input, output })` is called with an `output` file path, WGSL+ runs `collectLinkedSources(importFiles)` before linking or writing to disk:

- **Unconditional discovery:** `collectLinkedSources` gathers every top-level input and every transitively referenced `#include` path — **including paths only referenced inside inactive `#if 0` branches** (as well as missing paths or directories referenced there). Unreadable permission errors (`EACCES`, etc.) fail closed rather than silently bypassing overwrite protection.
- **Identity checks:** The resolved `output` path is compared against every collected source path using three checks:
  1. Resolved path equality (`path.resolve`)
  2. Canonical symlink target equality (`fs.realpathSync`)
  3. Hard-link inode identity (`stat.dev` and `stat.ino`)
- **Error before disk write:** If any check matches, `compile()` throws `Output file cannot be one of the import or included files: <output>` before modifying the filesystem.

## Statelessness & Source-Origin Accuracy

- **Fresh state per call:** Every `advanced.link()` and `compile()` call allocates a new link context. Consecutive compilations never share include-once sets or shadow `#define` state.
- **Accurate line mapping:** Skipped duplicate or inactive `#include` lines do not shift downstream line numbers — every emitted line retains its original `file` and 1-based `line` in `SourceOrigin` metadata (see [Error & Line Mapping](error-line-mapping.md)).

## Related Pages

- [Preprocessor Directives](preprocessor-directives.md)
- [Error & Line Mapping](error-line-mapping.md)
- [CLI & Programmatic API Reference](cli-and-api.md)
- [Examples & Interactive Playground](showcase.html)
