# Multi-Format Output

After linking, preprocessing, and any optional transform, WGSL+ emits the compiled shader through `generateOutput` (`src/tools/generate-output.ts`). You can emit raw WGSL or wrap the shader string in a JavaScript or TypeScript module so bundlers and runtimes can import it directly without custom asset loaders.

## Supported Output Formats

WGSL+ supports three `OutputFormat` values (`'wgsl' | 'js' | 'ts'`):

| Format | Extension | `exportType` | Generated Output |
| --- | --- | --- | --- |
| `'wgsl'` | `.wgsl` | Not allowed | Raw WGSL passthrough (unmodified, unescaped) |
| `'js'` | `.js` | `'esm'` (default) | `` export default `<escaped WGSL>`; `` |
| `'js'` | `.js` | `'commonjs'` | `` module.exports = `<escaped WGSL>`; `` |
| `'ts'` | `.ts` | Not allowed | `` export default `<escaped WGSL>`; `` |

> [!NOTE]
> TypeScript outputs (`.ts` / `format: 'ts'`) always emit an ESM default export template literal (`export default \`...\`;`). Passing `exportType` (programmatic API) or `--export-type` / `-t` (CLI) for `.ts` or `.wgsl` outputs throws an error.

## Template-Literal Escaping Rules

When emitting `.js` or `.ts`, `generateOutput` wraps the shader inside a JavaScript template literal and escapes special sequences in the following exact order:

1. `\` → `\\` (escaped first so subsequent escape sequences are not double-escaped)
2. `` ` `` → `` \` ``
3. `${` → `\${`

Raw `.wgsl` output performs no escaping and returns the shader string verbatim.

### Escaping Example

Given a shader containing a backslash, backticks, and `${...}` inside a comment:

```wgsl
// Path: C:\shaders\note — `template` ${value}
fn main() -> vec3<f32> {
  return vec3<f32>(1.0, 0.5, 0.0);
}
```

Compiling to `.ts` or `.js` (ESM) produces:

```ts
export default `// Path: C:\\shaders\\note — \`template\` \${value}
fn main() -> vec3<f32> {
  return vec3<f32>(1.0, 0.5, 0.0);
}`;
```

When evaluated by JavaScript or TypeScript, the exported string restores the exact original WGSL source character for character.

## `format` vs `output` Precedence

`compile(options)` (`src/compile.ts`) supports both in-memory compilation and writing directly to disk:

- **In-memory mode (`output` omitted):**
  - Uses `options.format`, which defaults to `'wgsl'`.
  - Passes a synthetic filename (`output.${format}`) to `generateOutput`.
  - Writes nothing to disk and returns `{ code }` (`outputPath` is `undefined`).
- **Disk-write mode (`output` provided):**
  - Resolves `outputPath = path.resolve(options.output)`.
  - Validates that the extension is `.wgsl`, `.js`, or `.ts`.
  - Enforces overwrite protection against all top-level inputs and transitively `#include`d files collected by `collectLinkedSources` (including paths in inactive conditional branches, symlinks, and hard links; see [Include Linker & Include-Once Guards](include-linker.md)).
  - Derives the output format strictly from the `output` file extension, overriding any `options.format` value.
  - Creates parent directories recursively (`fs.mkdirSync(outputDir, { recursive: true })`), writes `code` to `outputPath`, and returns `{ code, outputPath }`.

## `exportType` Defaults & Validation Errors

`ExportType` accepts `'esm' | 'commonjs'`:

- For `.js` / `format: 'js'`, omitting `exportType` defaults to `'esm'`.
- Passing any value other than `'esm'` or `'commonjs'` for `.js` throws:
  - `Invalid export type: <value>. Must be 'esm' or 'commonjs'`
- Passing `exportType` (or CLI `-t` / `--export-type`) for `.wgsl` or `.ts` throws:
  - `Export type should not be specified for non-js outputs`
- Passing an unsupported file extension to `output` throws:
  - `Output file must be .wgsl, .js, or .ts: <path>` (in `compile()`)
  - `Unsupported output extension: <ext>. Must be .wgsl, .js, or .ts` (in `generateOutput`)

## CLI Examples

```bash
# Raw WGSL file
npx wgsl-plus input.wgsl -o dist/shader.wgsl

# JavaScript ESM (default exportType)
npx wgsl-plus a.wgsl b.wgsl -o dist/shader.js

# JavaScript ESM (explicit)
npx wgsl-plus a.wgsl b.wgsl -o dist/shader.js --export-type esm

# JavaScript CommonJS
npx wgsl-plus a.wgsl b.wgsl -o dist/shader.js -t commonjs

# TypeScript module (always ESM default export; omit --export-type)
npx wgsl-plus main.wgsl -o dist/shader.ts
```

## Programmatic Examples

```ts
import { compile } from 'wgsl-plus';

// 1. In-memory WGSL (format defaults to 'wgsl')
const wgslResult = compile({
  input: 'shaders/main.wgsl',
});

// 2. In-memory CommonJS module string (nothing written to disk)
const cjsResult = compile({
  input: 'shaders/main.wgsl',
  format: 'js',
  exportType: 'commonjs',
});

// 3. Write a TypeScript module to disk (creates parent directories)
const tsResult = compile({
  input: ['shaders/common.wgsl', 'shaders/main.wgsl'],
  output: 'generated/shader.ts',
});
// tsResult.outputPath is the resolved absolute path to generated/shader.ts
```

## Related Pages

- [CLI & Programmatic API Reference](cli-and-api.md)
- [Minify, Prettify & Obfuscate](transforms.md)
- [Include Linker & Include-Once Guards](include-linker.md)
- [Examples & Interactive Playground](showcase.html)
