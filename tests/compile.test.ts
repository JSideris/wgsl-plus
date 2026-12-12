import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { compile } from '../src/index';

describe('compile', () => {
	let tempDir: string;
	let inputFile: string;
	let includedFile: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-compile-'));
		includedFile = path.join(tempDir, 'utils.wgsl');
		inputFile = path.join(tempDir, 'main.wgsl');

		fs.writeFileSync(includedFile, [
			'#define SHARED_VALUE 42',
			'fn shared_helper() -> u32 {',
			'  return SHARED_VALUE;',
			'}',
			'',
		].join('\n'));

		fs.writeFileSync(inputFile, [
			'#include "utils.wgsl"',
			'#define WIDTH 800',
			'#binding "data"',
			'#entrypoint "main"',
			'fn main() -> u32 {',
			'  return WIDTH + shared_helper();',
			'}',
			'',
		].join('\n'));
	});

	afterEach(() => {
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	test('links, preprocesses, and returns WGSL code by default', () => {
		const result = compile({ input: inputFile });

		expect(result.code).toContain('fn shared_helper()');
		expect(result.code).toContain('return 800 + shared_helper()');
		expect(result.code).not.toContain('#include');
		expect(result.code).not.toContain('#define');
		expect(result.code).not.toContain('#binding');
		expect(result.code).not.toContain('#entrypoint');
		expect(result.outputPath).toBeUndefined();
	});

	test('accepts multiple input files as an array', () => {
		const second = path.join(tempDir, 'second.wgsl');
		fs.writeFileSync(second, 'fn second() {}\n');

		const result = compile({ input: [inputFile, second] });

		expect(result.code).toContain('fn shared_helper()');
		expect(result.code).toContain('fn second()');
	});

	test('rejects an empty input array without changing the output', () => {
		const outputPath = path.join(tempDir, 'out.wgsl');
		fs.writeFileSync(outputPath, 'existing');
		expect(() => compile({ input: [], output: outputPath })).toThrow(/At least one input/);
		expect(fs.readFileSync(outputPath, 'utf8')).toBe('existing');
	});

	test('rejects output that would overwrite a transitively included source file', () => {
		const shared = path.join(tempDir, 'shared.wgsl');
		const mid = path.join(tempDir, 'mid.wgsl');
		const root = path.join(tempDir, 'root.wgsl');
		const sharedOriginal = 'fn shared() -> u32 { return 7; }\n';

		fs.writeFileSync(shared, sharedOriginal);
		fs.writeFileSync(mid, '#include "shared.wgsl"\nfn mid() {}\n');
		fs.writeFileSync(root, '#include "mid.wgsl"\nfn root() {}\n');

		expect(() => compile({
			input: root,
			output: shared,
		})).toThrow(/cannot be one of the (import|included)/i);

		expect(fs.readFileSync(shared, 'utf8')).toBe(sharedOriginal);
	});

	test('rejects output that would overwrite a file included only in an inactive branch', () => {
		const common = path.join(tempDir, 'common.wgsl');
		const root = path.join(tempDir, 'main.wgsl');
		const commonOriginal = 'fn common() {}\n';

		fs.writeFileSync(common, commonOriginal);
		fs.writeFileSync(
			root,
			'#if 0\n#include "common.wgsl"\n#endif\nfn main() {}\n',
		);

		expect(() => compile({
			input: root,
			output: common,
		})).toThrow(/cannot be one of the (import|included)/i);

		expect(fs.readFileSync(common, 'utf8')).toBe(commonOriginal);
	});

	test('rejects output that would overwrite a transitive include of an inactive include', () => {
		const nested = path.join(tempDir, 'nested.wgsl');
		const common = path.join(tempDir, 'common.wgsl');
		const root = path.join(tempDir, 'main.wgsl');
		const nestedOriginal = 'fn nested() {}\n';

		fs.writeFileSync(nested, nestedOriginal);
		fs.writeFileSync(common, '#include "nested.wgsl"\nfn common() {}\n');
		fs.writeFileSync(
			root,
			'#if 0\n#include "common.wgsl"\n#endif\nfn main() {}\n',
		);

		expect(() => compile({
			input: root,
			output: nested,
		})).toThrow(/cannot be one of the (import|included)/i);

		expect(fs.readFileSync(nested, 'utf8')).toBe(nestedOriginal);
	});

	test('rejects output targeting a missing inactive include path', () => {
		const missing = path.join(tempDir, 'missing.wgsl');
		const root = path.join(tempDir, 'main.wgsl');

		fs.writeFileSync(
			root,
			'#if 0\n#include "missing.wgsl"\n#endif\nfn main() {}\n',
		);

		expect(() => compile({
			input: root,
			output: missing,
		})).toThrow(/cannot be one of the (import|included)/i);

		expect(fs.existsSync(missing)).toBe(false);
	});

	test('compiles when an inactive include points at a directory and output is set', () => {
		const dirTarget = path.join(tempDir, 'not-a-shader');
		const root = path.join(tempDir, 'main.wgsl');
		const output = path.join(tempDir, 'out.wgsl');

		fs.mkdirSync(dirTarget);
		fs.writeFileSync(
			root,
			'#if 0\n#include "not-a-shader"\n#endif\nfn main() {}\n',
		);

		const result = compile({ input: root, output });

		expect(result.code).toContain('fn main()');
		expect(fs.readFileSync(output, 'utf8')).toContain('fn main()');
	});

	test('still rejects overwriting a directory path referenced by an inactive include', () => {
		const dirTarget = path.join(tempDir, 'common.wgsl');
		const root = path.join(tempDir, 'main.wgsl');

		fs.mkdirSync(dirTarget);
		fs.writeFileSync(
			root,
			'#if 0\n#include "common.wgsl"\n#endif\nfn main() {}\n',
		);

		expect(() => compile({
			input: root,
			output: dirTarget,
		})).toThrow(/cannot be one of the (import|included)/i);
	});

	test('rejects output that is a symlink to an included source file', () => {
		const shared = path.join(tempDir, 'shared.wgsl');
		const root = path.join(tempDir, 'root.wgsl');
		const outputLink = path.join(tempDir, 'output.wgsl');
		const sharedOriginal = 'fn shared() -> u32 { return 11; }\n';

		fs.writeFileSync(shared, sharedOriginal);
		fs.writeFileSync(root, '#include "shared.wgsl"\nfn root() {}\n');
		fs.symlinkSync(shared, outputLink);

		expect(() => compile({
			input: root,
			output: outputLink,
		})).toThrow(/cannot be one of the (import|included)/i);

		expect(fs.readFileSync(shared, 'utf8')).toBe(sharedOriginal);
	});

	test('rejects output that is a hard link to an included source file', () => {
		const shared = path.join(tempDir, 'shared.wgsl');
		const root = path.join(tempDir, 'root.wgsl');
		const outputLink = path.join(tempDir, 'output.wgsl');
		const sharedOriginal = 'fn shared() -> u32 { return 13; }\n';

		fs.writeFileSync(shared, sharedOriginal);
		fs.writeFileSync(root, '#include "shared.wgsl"\nfn root() {}\n');
		fs.linkSync(shared, outputLink);

		expect(() => compile({
			input: root,
			output: outputLink,
		})).toThrow(/cannot be one of the (import|included)/i);

		expect(fs.readFileSync(shared, 'utf8')).toBe(sharedOriginal);
	});

	test('preserves backslashes and template literal characters in JS and TS output', () => {
		const source = '// C:\\users\\shaders \\n ` ${value}';
		fs.writeFileSync(inputFile, source);
		for (const format of ['js', 'ts'] as const) {
			const code = compile({ input: inputFile, format, ...(format === 'js' ? { exportType: 'commonjs' as const } : {}) }).code;
			const expression = code.replace(/^(module\.exports = |export default )/, '').replace(/;$/, '');
			expect(Function(`return ${expression}`)()).toBe(source);
		}
	});

	test('writes a .wgsl file when output is provided', () => {
		const outputPath = path.join(tempDir, 'out.wgsl');
		const result = compile({ input: inputFile, output: outputPath });

		expect(result.outputPath).toBe(path.resolve(outputPath));
		expect(fs.existsSync(outputPath)).toBe(true);
		expect(fs.readFileSync(outputPath, 'utf8')).toBe(result.code);
		expect(result.code).toContain('fn main()');
	});

	test('writes ESM JavaScript when output ends with .js', () => {
		const outputPath = path.join(tempDir, 'out.js');
		const result = compile({
			input: inputFile,
			output: outputPath,
			exportType: 'esm',
		});

		expect(result.code.startsWith('export default `')).toBe(true);
		expect(result.code).toContain('fn main()');
		expect(fs.readFileSync(outputPath, 'utf8')).toBe(result.code);
	});

	test('writes CommonJS JavaScript when exportType is commonjs', () => {
		const outputPath = path.join(tempDir, 'out.js');
		const result = compile({
			input: inputFile,
			output: outputPath,
			exportType: 'commonjs',
		});

		expect(result.code.startsWith('module.exports = `')).toBe(true);
		expect(fs.readFileSync(outputPath, 'utf8')).toBe(result.code);
	});

	test('writes TypeScript when output ends with .ts', () => {
		const outputPath = path.join(tempDir, 'out.ts');
		const result = compile({ input: inputFile, output: outputPath });

		expect(result.code.startsWith('export default `')).toBe(true);
		expect(fs.readFileSync(outputPath, 'utf8')).toBe(result.code);
	});

	test('supports format option without writing a file', () => {
		const result = compile({ input: inputFile, format: 'js', exportType: 'esm' });

		expect(result.outputPath).toBeUndefined();
		expect(result.code.startsWith('export default `')).toBe(true);
		expect(result.code).toContain('fn main()');
	});

	test('minifies when minify is true', () => {
		const result = compile({ input: inputFile, minify: true });
		const plain = compile({ input: inputFile });

		expect(result.code.length).toBeLessThan(plain.code.length);
		expect(result.code).toContain('fn main()');
	});

	test('prettifies when prettify is true', () => {
		const ugly = path.join(tempDir, 'ugly.wgsl');
		fs.writeFileSync(ugly, 'fn main(){return 1;}');

		const result = compile({ input: ugly, prettify: true });

		expect(result.code).toContain('\n');
		expect(result.code).toContain('fn main()');
	});

	test('obfuscates when obfuscate is true and preserves binding directives until obfuscation', () => {
		const result = compile({ input: inputFile, obfuscate: true });

		expect(result.code).not.toContain('shared_helper');
		expect(result.code).not.toContain('#binding');
		expect(result.code).toContain('main');
	});

	test('rejects multiple transform flags', () => {
		expect(() => compile({
			input: inputFile,
			minify: true,
			prettify: true,
		})).toThrow(/Only one of obfuscate, minify, prettify can be used/);
	});

	test('rejects missing input files', () => {
		expect(() => compile({
			input: path.join(tempDir, 'missing.wgsl'),
		})).toThrow(/Import file not found/);
	});

	test('rejects non-wgsl input files', () => {
		const bad = path.join(tempDir, 'bad.txt');
		fs.writeFileSync(bad, 'fn main() {}');

		expect(() => compile({ input: bad })).toThrow(/Import file must be \.wgsl/);
	});

	test('rejects invalid output extensions', () => {
		expect(() => compile({
			input: inputFile,
			output: path.join(tempDir, 'out.txt'),
		})).toThrow(/Output file must be \.wgsl, \.js, or \.ts/);
	});
});
