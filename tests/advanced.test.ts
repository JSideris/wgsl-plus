import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { advanced } from '../src/index';

describe('advanced API', () => {
	test('exposes preprocess and link as functions', () => {
		expect(typeof advanced.preprocess).toBe('function');
		expect(typeof advanced.link).toBe('function');
	});

	describe('advanced.preprocess', () => {
		test('expands macros and evaluates conditionals', () => {
			const source = [
				'#define WIDTH 800',
				'#define ENABLE_FEATURE',
				'#ifdef ENABLE_FEATURE',
				'const width: u32 = WIDTH;',
				'#else',
				'const width: u32 = 0;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);

			expect(result).toContain('const width: u32 = 800;');
			expect(result).not.toContain('#define');
			expect(result).not.toContain('#ifdef');
			expect(result).not.toContain('const width: u32 = 0;');
		});

		test('handles undef and nested conditionals', () => {
			const source = [
				'#define A 1',
				'#undef A',
				'#ifndef A',
				'const ok: u32 = 1;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);

			expect(result).toContain('const ok: u32 = 1;');
		});
	});

	describe('advanced.link', () => {
		let tempDir: string;

		beforeEach(() => {
			tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-link-'));
		});

		afterEach(() => {
			fs.rmSync(tempDir, { recursive: true, force: true });
		});

		test('resolves #include directives recursively', () => {
			const leaf = path.join(tempDir, 'leaf.wgsl');
			const mid = path.join(tempDir, 'mid.wgsl');
			const root = path.join(tempDir, 'root.wgsl');

			fs.writeFileSync(leaf, 'fn leaf() {}\n');
			fs.writeFileSync(mid, '  \t#include "leaf.wgsl"\nfn mid() {}\n');
			fs.writeFileSync(root, '#include "mid.wgsl"\nfn root() {}\n');

			const result = advanced.link([root]);

			expect(result).toContain('fn leaf()');
			expect(result).toContain('fn mid()');
			expect(result).toContain('fn root()');
			expect(result).not.toContain('#include');
		});

		test('links multiple entry files in order', () => {
			const a = path.join(tempDir, 'a.wgsl');
			const b = path.join(tempDir, 'b.wgsl');
			fs.writeFileSync(a, 'fn a() {}\n');
			fs.writeFileSync(b, 'fn b() {}\n');

			const result = advanced.link([a, b]);

			expect(result.indexOf('fn a()')).toBeLessThan(result.indexOf('fn b()'));
		});

		test('throws on circular includes', () => {
			const a = path.join(tempDir, 'a.wgsl');
			const b = path.join(tempDir, 'b.wgsl');
			fs.writeFileSync(a, '#include "b.wgsl"\n');
			fs.writeFileSync(b, '#include "a.wgsl"\n');

			expect(() => advanced.link([a])).toThrow(/Circular dependency detected/);
		});

		test('preserves indented #include inside a multi-line block comment', () => {
			const root = path.join(tempDir, 'root.wgsl');
			const source = [
				'/*',
				'  #include "missing.wgsl"',
				'*/',
				'fn root() {}',
				'',
			].join('\n');
			fs.writeFileSync(root, source);

			const result = advanced.link([root]);

			expect(result).toContain('  #include "missing.wgsl"');
			expect(result).toContain('fn root()');
		});

		test('preserves #include inside nested WGSL block comments', () => {
			const root = path.join(tempDir, 'root.wgsl');
			const source = [
				'/* outer',
				'  /* inner',
				'  #include "missing.wgsl"',
				'  */',
				'*/',
				'fn root() {}',
				'',
			].join('\n');
			fs.writeFileSync(root, source);

			const result = advanced.link([root]);

			expect(result).toContain('#include "missing.wgsl"');
			expect(result).toContain('fn root()');
		});

		test('preserves #include inside a line comment', () => {
			const root = path.join(tempDir, 'root.wgsl');
			fs.writeFileSync(root, '// #include "missing.wgsl"\nfn root() {}\n');

			const result = advanced.link([root]);

			expect(result).toContain('// #include "missing.wgsl"');
			expect(result).toContain('fn root()');
		});

		test('still resolves genuine indented #include outside comments', () => {
			const helper = path.join(tempDir, 'helper.wgsl');
			const root = path.join(tempDir, 'root.wgsl');
			fs.writeFileSync(helper, 'fn helper() {}\n');
			fs.writeFileSync(root, '  #include "helper.wgsl"\nfn root() {}\n');

			const result = advanced.link([root]);

			expect(result).toContain('fn helper()');
			expect(result).toContain('fn root()');
			expect(result).not.toContain('#include');
		});

		test('preserves closing */ when #include appears after it on the same line', () => {
			const helper = path.join(tempDir, 'helper.wgsl');
			const root = path.join(tempDir, 'root.wgsl');
			fs.writeFileSync(helper, 'fn helper() {}\n');
			fs.writeFileSync(root, '/*\n*/ #include "helper.wgsl"\nfn root() {}\n');

			const result = advanced.link([root]);

			expect(result).toContain('*/');
			expect(result).toContain('#include "helper.wgsl"');
			expect(result).not.toContain('fn helper()');
			expect(result).toContain('fn root()');
			expect((result.match(/\/\*/g) || []).length).toBe((result.match(/\*\//g) || []).length);
		});

		test('preserves inline block comment before #include on the same line', () => {
			const helper = path.join(tempDir, 'helper.wgsl');
			const root = path.join(tempDir, 'root.wgsl');
			fs.writeFileSync(helper, 'fn helper() {}\n');
			fs.writeFileSync(root, '/* inline */ #include "helper.wgsl"\nfn root() {}\n');

			const result = advanced.link([root]);

			expect(result).toContain('/* inline */');
			expect(result).toContain('#include "helper.wgsl"');
			expect(result).not.toContain('fn helper()');
			expect(result).toContain('fn root()');
			expect((result.match(/\/\*/g) || []).length).toBe((result.match(/\*\//g) || []).length);
		});

		test('resolves #include on the next line after a closing */', () => {
			const helper = path.join(tempDir, 'helper.wgsl');
			const root = path.join(tempDir, 'root.wgsl');
			fs.writeFileSync(helper, 'fn helper() {}\n');
			fs.writeFileSync(root, '/*\n*/\n#include "helper.wgsl"\nfn root() {}\n');

			const result = advanced.link([root]);

			expect(result).toContain('*/');
			expect(result).toContain('fn helper()');
			expect(result).toContain('fn root()');
			expect(result).not.toContain('#include');
		});
	});
});
