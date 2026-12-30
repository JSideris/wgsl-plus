# Preprocessor Directives

WGSL+ implements a C-style preprocessor (`src/tools/preprocessing/conditional-processor.ts`, `evaluator.ts`, and `macro-expander.ts`) that runs after file linking and before optional code transforms.

## Line-Leading & Comment Scanning Rules

- **Line-leading syntax:** Directives must appear at the start of a line with optional leading whitespace before `#`, outside `//` line comments and WGSL `/* ... */` block comments.
- **Nested WGSL block comments:** WGSL block comments nest (`/* outer /* inner */ still comment */`). The scanner tracks block-comment nesting depth across lines.
- **Post-comment `#` is not a directive:** A line that begins inside an open multi-line block comment already carries non-directive content in the logical shader stream, so a `#...` appearing on the same line after the closing `*/` is **not** treated as a line-leading directive.
- **Directives inside comments:** Any `#...` inside `//` or `/* ... */` comments is ignored by the preprocessor and preserved verbatim in the output.
- **Comment stripping on directives:** Trailing `//` comments on directive lines are stripped before directive parsing. Inside `#define` values, both `//` and nested `/* ... */` comments are stripped (`stripPreprocessorComments`), while quoted strings (`"`, `'`, `` ` ``) keep comment delimiters intact.
- **Blank-line cleanup:** After conditional processing and macro expansion, consecutive empty lines are collapsed to a single empty line and trailing empty lines are removed.

## Supported Directives

| Directive | Behavior & Error Diagnostics |
| --- | --- |
| `#include "path.wgsl"` | Recursive file include resolved during the linking stage relative to the including file (see [Include Linker & Include-Once Guards](include-linker.md)). A leftover or malformed `#include` in an active branch during preprocessing throws `Unexpected #include directive (includes must be resolved during linking)`. |
| `#define NAME` / `#define NAME value` | Defines an object-like macro. Comments are stripped from `value` and any previously defined macros referenced in `value` are expanded at definition time. Missing or invalid names throw `Invalid or missing macro name in #define`. |
| `#define NAME(a, b) body` | Defines a function-like macro. The body is stored unexpanded (with comments stripped) and parameters substitute on word boundaries when invoked. Calling with the wrong arity throws `Macro <NAME> expects <expected> arguments, got <actual>`. |
| `#undef NAME` | Removes a previously defined macro in active branches. Missing or invalid names throw `Invalid or missing macro name in #undef`. |
| `#ifdef NAME` / `#ifndef NAME` | Includes following lines when `NAME` is defined (`#ifdef`) or not defined (`#ifndef`). Missing or invalid names throw `Invalid or missing macro name in #ifdef` or `Invalid or missing macro name in #ifndef`. |
| `#if EXPR` / `#elif EXPR` / `#else` / `#endif` | Expression-based conditional compilation. Structural mismatches throw `Unexpected #elif without matching #if`, `Unexpected #elif after #else`, `Unexpected #else without matching #if`, `Multiple #else directives for the same conditional`, `Unexpected #endif without matching #if`, or `Unmatched #if, #ifdef, or #ifndef`. |
| `#binding "name"` | Shader configuration directive preserved by the preprocessor in active branches. Consumed by `obfuscate` (emitting `//#!binding oldName newName`) and stripped by `compile()` when obfuscation is not enabled. |
| `#entrypoint "name"` | Entry-point directive preserved by the preprocessor in active branches. Preserves specified function names under `obfuscate` (defaults to `"main"` if omitted) and stripped by `compile()` when obfuscation is not enabled. |

> [!WARNING]
> `#pragma` (including `#pragma once`) and `#error` are **not supported**. In active branches, any unrecognized directive fails loudly with a `WgslPlusError` such as `Unknown directive: #pragma`, `Unknown directive: #error`, `Unknown directive: #defien`, or `Unknown directive: #` (bare `#`). Inside inactive branches (such as `#if 0`) and inside `//` or `/* ... */` comments, unknown directives are ignored. `#pragma once` is not needed because automatic include-once is built into the [Include Linker & Include-Once Guards](include-linker.md).

## `#if` and `#elif` Expression Semantics

Conditional expressions are evaluated by `evaluateExpression` (`src/tools/preprocessing/evaluator.ts`):

- **`defined(NAME)` operator:** Evaluates to `1` if `NAME` is currently defined and `0` otherwise. Bare or malformed forms such as `defined()` or `defined FOO` without parentheses throw `Malformed preprocessor expression: "<expr>" (invalid defined operator)`. Comments (`//` and nested `/* ... */`) are stripped before `defined` validation so words inside comments do not trigger errors; an unterminated block comment throws `Malformed preprocessor expression: "<expr>" (unterminated block comment)`.
- **Operators and truthiness:** Supports comparisons (`==`, `!=`, `<`, `<=`, `>`, `>=`), logical operators (`&&`, `||`, `!`), arithmetic (`+`, `-`, `*`, `/`), and parentheses `(...)`. Standalone non-zero integers evaluate truthy (`0` is falsy).
- **Identifier token comparison:** `LEFT == RIGHT` and `LEFT != RIGHT` compare effective expanded object-macro tokens before numeric fallback, so symbolic flags work naturally:

```wgsl
#define RENDERER VULKAN
#if RENDERER == VULKAN
const USE_VULKAN: bool = true;
#endif
```

- **Undefined identifiers:** Outside identifier-to-identifier `==` / `!=` comparisons, undefined identifiers (and unexpanded function-like macro names) evaluate to `0`.
- **String literals rejected:** String literals (`"..."`, `'...'`, `` `...` ``) are disallowed in `#if` and `#elif` — both directly (`#if "hello"`) and via macro expansion (`#define X "hello"` followed by `#if X`) — throwing `Malformed preprocessor expression: "<expr>" (string literals are not allowed)`.
- **Strict error reporting:** Empty conditions (`#if`) throw `Malformed preprocessor expression: empty condition`, and syntax errors (`#if (1 + 2`, `#if 1 +`, `#if && 1`, `#if 1 2`, `#if @`) throw `WgslPlusError` instead of silently evaluating to false.

## Macro Expansion & Safety Guards

- **Recursion protection ("blue paint"):** In `#if` / `#elif` expressions, object-like macro expansion tracks active macro names so self-referential (`#define X X+X`) and mutually recursive (`#define A B` / `#define B A`) macros stop re-expanding their own active name instead of looping indefinitely.
- **Expression expansion cap (`65,536` characters):** `#if` / `#elif` expansion enforces an incremental `MAX_EXPANDED_LENGTH = 65536` budget, throwing `Macro expansion exceeded maximum length (65536) in "<expr>"` before allocating oversized strings.
- **Shader-body expansion (`macro-expander.ts`):** Macros expand only in code — string literals and `//` or nested `/* ... */` comments are copied verbatim. When splicing a macro replacement would accidentally glue adjacent characters into `//`, `/*`, or `*/`, the expander inserts a separating space. A `MAX_ITERATIONS = 100` guard prevents runaway recursive body expansions.
- **Numeric literal word boundaries:** Identifier matching respects word boundaries so hex literals (`0xFF`), integer suffixes (`0u`), and float exponents (`1e5`) are never partially rewritten by macros named `xFF`, `u`, or `e5`. In `#if` expressions, `0xFF` and `1e5` evaluate numerically, while WGSL type suffixes such as `0u` are not valid `#if` syntax and throw `Malformed preprocessor expression`.

## Verified Examples

### Feature Toggling (`SHADOW_QUALITY`)

```wgsl
#define SHADOW_QUALITY 2  // 0=off, 1=low, 2=high

struct LightingConfig {
  #if SHADOW_QUALITY > 0
    shadowEnabled: bool,
    #if SHADOW_QUALITY > 1
      shadowResolution: f32,
      shadowCascades: u32,
    #endif
  #endif
  ambientIntensity: f32,
};
```

With `SHADOW_QUALITY` set to `2`, all three shadow fields (`shadowEnabled`, `shadowResolution`, `shadowCascades`) plus `ambientIntensity` are emitted. Setting `SHADOW_QUALITY` to `1` keeps `shadowEnabled` and omits `shadowResolution` / `shadowCascades`; setting it to `0` keeps only `ambientIntensity`.

### Platform-Specific Code (`MOBILE`)

```wgsl
#ifdef MOBILE
  #define MAX_LIGHTS 4
  #define WORKGROUP_SIZE 64
#else
  #define MAX_LIGHTS 16
  #define WORKGROUP_SIZE 128
#endif

@compute @workgroup_size(WORKGROUP_SIZE)
fn compute_lighting() {
  let limit: u32 = MAX_LIGHTS;
}
```

When `MOBILE` is not defined, `WORKGROUP_SIZE` expands to `128` and `MAX_LIGHTS` expands to `16`. Defining `#define MOBILE` switches them to `64` and `4`.

### Shader Variants (`VARIANT_NORMAL_MAPPING` & `VARIANT_SKINNING`)

```wgsl
#define VARIANT_NORMAL_MAPPING
#define VARIANT_SKINNING

struct VertexInput {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,

  #ifdef VARIANT_NORMAL_MAPPING
    @location(2) tangent: vec4<f32>,
    @location(3) texcoord: vec2<f32>,
  #else
    @location(2) texcoord: vec2<f32>,
  #endif

  #ifdef VARIANT_SKINNING
    @location(4) joints: vec4<u32>,
    @location(5) weights: vec4<f32>,
  #endif
};

#entrypoint "vs_main"
@vertex
fn vs_main(in: VertexInput) -> @builtin(position) vec4<f32> {
  return vec4<f32>(in.position, 1.0);
}
```

### Function-Like Macros, `#undef`, and `defined()`

```wgsl
#define WIDTH 800
#define MAX(a, b) ((a) > (b) ? (a) : (b))
#define FEATURE_A

fn example(x: f32, y: f32) -> f32 {
  let w: i32 = WIDTH;
  let m: f32 = MAX(x, y);
  #undef WIDTH
  #if defined(FEATURE_A) && !defined(FEATURE_B)
    return m + f32(w);
  #endif
  return m;
}
```

## Related Pages

- [Include Linker & Include-Once Guards](include-linker.md)
- [Minify, Prettify & Obfuscate](transforms.md)
- [Error & Line Mapping](error-line-mapping.md)
- [Notes & Limitations](limitations.md)
