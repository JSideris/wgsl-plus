# Minify, Prettify & Obfuscate

After linking and preprocessing, `compile()` can apply one optional code transform before generating output: `minify`, `prettify`, or `obfuscate`.

## Mutual Exclusion Rule

At most **one** transform may be enabled per `compile()` or CLI invocation:

| Transform | CLI Flag | `CompileOptions` Field |
| --- | --- | --- |
| Minify | `-m`, `--minify` | `minify: true` |
| Prettify | `-p`, `--prettify` | `prettify: true` |
| Obfuscate | `-b`, `--obfuscate` | `obfuscate: true` |

Enabling two or more transform flags throws:

```text
Only one of obfuscate, minify, prettify can be used
```

All three transforms tokenize the preprocessed shader through `tokenizeWgsl(code, origins)`. Any unexpected character encountered during tokenization throws a `WgslPlusError` mapped back to its original `SourceOrigin` location (see [Error & Line Mapping](error-line-mapping.md)).

## Minify (`-m` / `minify: true`)

Implemented in `src/tools/minify.ts`, minification compacts WGSL while keeping token boundaries valid:

- **Strips comments:** Removes all `//` line comments and `/* ... */` block comments.
- **Removes trailing struct semicolons:** Drops the optional `;` immediately after `}` in `struct <Name> { ... };` definitions.
- **Minimal spacing:** Removes all other whitespace, inserting a single space only when required to prevent token merging:
  - Between two identifier-like tokens (`identifier`, `keyword`, or `builtin`), or between an identifier-like token and a `number`.
  - After a parameterless attribute (no `(` in the attribute token, such as `@vertex`, `@fragment`, `@compute`) followed by an identifier-like token. Attributes with parameters (such as `@location(0)` or `@group(0)`) do not receive a trailing space.

### Minify Example

Input WGSL:

```wgsl
// Vertex payload
struct VertexOut {
  @builtin(position) pos: vec4<f32>,
};

@vertex
fn vs_main(@location(0) p: vec3<f32>) -> VertexOut {
  return VertexOut(vec4<f32>(p, 1.0));
}
```

Minified output:

```wgsl
struct VertexOut{@builtin(position)pos:vec4<f32>,}@vertex fn vs_main(@location(0)p:vec3<f32>)->VertexOut{return VertexOut(vec4<f32>(p,1.0));}
```

## Prettify (`-p` / `prettify: true`)

Implemented in `src/tools/prettify.ts`, the prettifier re-formats tokenized WGSL with consistent layout:

- **4-space indentation:** Increases indentation level on `{` and decreases it on `}`.
- **Preserves comments:** Keeps single-line `//` and multi-line `/* ... */` comments with normalized indentation.
- **Type & expression spacing:**
  - Keeps generic type angle brackets tight without inner spaces (`vec3<f32>`, `array<vec4<u32>>`).
  - Places a single space after `:` in type annotations (`position: vec3<f32>`), after `,`, and after `;` inside `for(...)` headers.
  - Omits spaces between `if`/`for`/`while` and `(`, and before closing `)`, `]`, `}`, `,`, or `;`.
  - Spaces binary operators and keeps `};` on the closing line of `struct` definitions.

> [!NOTE]
> The prettifier currently has about 5 non-critical failing test cases related to whitespace nuances. Inspect formatted output when exact formatting matters; see [Notes & Limitations](limitations.md).

## Obfuscate (`-b` / `obfuscate: true`)

Implemented under `src/tools/obfuscation/`, obfuscation strips comments, compacts whitespace, and renames declared identifiers to short deterministic base-36 names (`_0`, `_1`, `_2`, ...). The name counter resets (`resetNameIndex()`) on every call so repeated runs on the same input produce identical output.

### What Gets Renamed

- Declared functions (`fn <name>`) and their typed parameters (`param: Type`).
- Declared variables and constants (`let`, `var`, `const`).
- Declared structs (`struct <Name>`) and eligible struct members.

WGSL keywords and built-in functions/types are preserved.

### `#entrypoint "name"` Directive

Place `#entrypoint "name"` before a function declaration to prevent the obfuscator from renaming that entry point:

```wgsl
#entrypoint "vs_main"
@vertex
fn vs_main(@location(0) pos: vec3<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(pos, 1.0);
}
```

- You can declare multiple `#entrypoint` directives in a shader.
- When **no** `#entrypoint` directive is present, the function named `"main"` is preserved by default.

### `#binding "name"` Directive & `//#!binding` Mapping Comments

Declare `#binding "name"` for host-referenced resource variables whose obfuscated names your application needs to know:

```wgsl
#binding "uniforms"
#entrypoint "vs_main"

struct CameraData {
  view_proj: mat4x4<f32>,
  tint: vec4<f32>,
};

@group(0) @binding(0) var<uniform> uniforms: CameraData;

@vertex
fn vs_main(@location(0) pos: vec3<f32>) -> @builtin(position) vec4<f32> {
  return uniforms.view_proj * vec4<f32>(pos, 1.0);
}
```

When compiled with `obfuscate: true`, the obfuscator assigns `uniforms` a short identifier (for example `_2`) and prepends one `//#!binding <oldName> <newName>` mapping comment per declared binding at the top of the output, while keeping `vs_main` intact:

```wgsl
//#!binding uniforms _2
struct _3{_0:mat4x4<f32>,_1:vec4<f32>,}@group(0)@binding(0)var<uniform>_2:_3;@vertex fn vs_main(@location(0)_4:vec3<f32>)->@builtin(position)vec4<f32>{return _2._0*vec4<f32>(_4,1.0);}
```

(The exact assigned indices depend on declaration order, and the host application can parse leading `//#!binding <oldName> <newName>` lines to map original binding names to their obfuscated identifiers.)

### Behavior When Obfuscation Is Disabled

- **`compile()` without `obfuscate: true`:** Strips `#binding "..."` and `#entrypoint "..."` directive lines (including optional trailing `//` comments) before emitting raw output or running `minify` / `prettify`, while keeping `SourceOrigin` line numbers aligned.
- **Standalone `advanced.preprocess(code)`:** Preserves `#binding` and `#entrypoint` lines so callers feeding the output into a custom transform step still see them.

> [!WARNING]
> **Vector swizzle caveat:** Struct member names consisting of 1 to 4 characters drawn solely from `x, y, z, w, r, g, b, a` (all 4,680 / >4,000 combinations, such as `yz`, `xyz`, or `rba`) are intentionally **not** renamed by the obfuscator. Leaving those names intact avoids corrupting WGSL vector swizzle accesses like `.xyz` or `.rgba`.

## Related Pages

- [Preprocessor Directives](preprocessor-directives.md)
- [Multi-Format Output](multi-format-output.md)
- [Error & Line Mapping](error-line-mapping.md)
- [Notes & Limitations](limitations.md)
- [CLI & Programmatic API Reference](cli-and-api.md)
