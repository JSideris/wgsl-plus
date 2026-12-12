import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { compile, advanced, WgslPlusError } from '../src/index';
import tokenizeWgsl from '../src/tokenization/tokenize-wgsl';

describe('PER-1827 error locations', () => {
	let tempDir: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-locations-'));
	});

	afterEach(() => {
		fs.rmSync(tempDir, { recursive: true, force: true });
	});

	function write(name: string, contents: string): string {
		const filePath = path.join(tempDir, name);
		fs.mkdirSync(path.dirname(filePath), { recursive: true });
		fs.writeFileSync(filePath, contents);
		return filePath;
	}

	function expectWgslPlusError(
		fn: () => unknown,
		expected: { message?: RegExp | string; file?: string | RegExp; line?: number; column?: number },
	): WgslPlusError {
		let caught: unknown;
		try {
			fn();
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(WgslPlusError);
		const err = caught as WgslPlusError;
		if (expected.message !== undefined) {
			expect(err.message).toMatch(expected.message);
		}
		if (expected.file !== undefined) {
			if (typeof expected.file === 'string') {
				expect(err.file).toBe(expected.file);
				expect(err.message).toContain(expected.file);
			} else {
				expect(err.file).toMatch(expected.file);
				expect(err.message).toMatch(expected.file);
			}
		}
		if (expected.line !== undefined) {
			expect(err.line).toBe(expected.line);
			expect(err.message).toMatch(new RegExp(`(^|[^0-9])${expected.line}([^0-9]|$)`));
		}
		if (expected.column !== undefined) {
			expect(err.column).toBe(expected.column);
		}
		return err;
	}

	describe('link include failures', () => {
		test('missing #include reports including file and 1-based line', () => {
			const root = write('root.wgsl', [
				'fn before() {}',
				'#include "missing.wgsl"',
				'fn after() {}',
				'',
			].join('\n'));

			expectWgslPlusError(
				() => advanced.link([root]),
				{
					message: /Linked file not found/,
					file: root,
					line: 2,
				},
			);
		});

		test('circular #include reports including file and line', () => {
			const a = write('a.wgsl', [
				'fn a_start() {}',
				'#include "b.wgsl"',
				'',
			].join('\n'));
			const b = write('b.wgsl', [
				'// bounce back',
				'// another comment',
				'#include "a.wgsl"',
				'',
			].join('\n'));

			expectWgslPlusError(
				() => advanced.link([a]),
				{
					message: /Circular dependency detected/,
					file: b,
					line: 3,
				},
			);
		});

		test('missing #include with CRLF reports correct including line', () => {
			const root = write('crlf-root.wgsl', [
				'fn before() {}',
				'#include "nope.wgsl"',
				'fn after() {}',
				'',
			].join('\r\n'));

			expectWgslPlusError(
				() => advanced.link([root]),
				{
					message: /Linked file not found/,
					file: root,
					line: 2,
				},
			);
		});
	});

	describe('preprocessor errors with locations', () => {
		test('macro expansion in a definition reports the included file and line', () => {
			const helper = write('helper.wgsl', '#define ADD(a, b) a + b\n#define BAD ADD(1)\n');
			const root = write('root.wgsl', '#include "helper.wgsl"\n');
			expectWgslPlusError(() => compile({ input: root }), {
				message: /Macro ADD expects 2 arguments, got 1/,
				file: helper,
				line: 2,
			});
		});
		test('standalone advanced.preprocess reports 1-based line without a file', () => {
			const source = [
				'fn ok() {}',
				'#if 1',
				'fn kept() {}',
				// missing #endif
			].join('\n');

			const err = expectWgslPlusError(
				() => advanced.preprocess(source),
				{
					message: /Unmatched #if/,
					line: 2,
				},
			);
			expect(err.file).toBeUndefined();
			expect(err.message).toMatch(/^2:/);
		});

		test('stray #endif reports line without a file path', () => {
			const err = expectWgslPlusError(
				() => advanced.preprocess('fn a() {}\n#endif\n'),
				{
					message: /Unexpected #endif/,
					line: 2,
				},
			);
			expect(err.file).toBeUndefined();
		});

		test('preprocessor error inside nested #include reports included file and line', () => {
			const nested = write('nested/inner.wgsl', [
				'fn inner_ok() {}',
				'#if DEFINED_NOWHERE',
				'fn skipped() {}',
				// unmatched #if at line 2
			].join('\n'));
			const mid = write('mid.wgsl', [
				'// mid file',
				`#include "nested/inner.wgsl"`,
				'fn mid() {}',
				'',
			].join('\n'));
			const root = write('root.wgsl', [
				'#include "mid.wgsl"',
				'fn root() {}',
				'',
			].join('\n'));

			expectWgslPlusError(
				() => compile({ input: root }),
				{
					message: /Unmatched #if/,
					file: nested,
					line: 2,
				},
			);
		});

		test('preprocessor error in second top-level compile input', () => {
			const first = write('first.wgsl', 'fn first() {}\n');
			const second = write('second.wgsl', [
				'fn second_ok() {}',
				'fn still_ok() {}',
				'#else',
				'fn bad() {}',
				'',
			].join('\n'));

			expectWgslPlusError(
				() => compile({ input: [first, second] }),
				{
					message: /Unexpected #else/,
					file: second,
					line: 3,
				},
			);
		});

		test('CRLF unmatched #if reports accurate line', () => {
			const source = ['fn ok() {}', '#ifdef MISSING', 'fn x() {}'].join('\r\n');
			expectWgslPlusError(
				() => advanced.preprocess(source),
				{
					message: /Unmatched #if/,
					line: 2,
				},
			);
		});
	});

	describe('tokenizer errors with locations', () => {
		test.each(['minify', 'prettify', 'obfuscate'] as const)(
			'%s omits an unreliable column after macro expansion', option => {
				const helper = write('helper.wgsl', '#define WIDTH 800\nlet x = WIDTH; $\n');
				const root = write('root.wgsl', '#include "helper.wgsl"\n');
				const err = expectWgslPlusError(() => compile({ input: root, [option]: true }), {
					message: /Unexpected character: \$/,
					file: helper,
					line: 2,
				});
				expect(err.column).toBeUndefined();
			},
		);
		test('standalone tokenize reports line and column without a file', () => {
			const source = 'let x = 5;\nlet y = $;';
			const err = expectWgslPlusError(
				() => tokenizeWgsl(source),
				{
					message: /Unexpected character: \$/,
					line: 2,
					column: 9,
				},
			);
			expect(err.file).toBeUndefined();
			expect(err.message).toMatch(/2:9:/);
		});

		test('standalone tokenize column is correct with CRLF', () => {
			const source = 'let x = 5;\r\nlet y = $;';
			expectWgslPlusError(
				() => tokenizeWgsl(source),
				{
					message: /Unexpected character: \$/,
					line: 2,
					column: 9,
				},
			);
		});

		test('tokenizer column accounts for multi-line block comments', () => {
			// `*/ let x = #;` → `#` is column 12
			const source = [
				'/*',
				' comment',
				'*/ let x = #;',
			].join('\n');
			expectWgslPlusError(
				() => tokenizeWgsl(source),
				{
					message: /Unexpected character: #/,
					line: 3,
					column: 12,
				},
			);
		});

		test('tokenizer error in #include after #if 0 strip keeps original file/line/column', () => {
			const helper = write('helper.wgsl', [
				'#if 0',
				'fn stripped_one() {}',
				'fn stripped_two() {}',
				'fn stripped_three() {}',
				'#endif',
				'fn ok() {}',
				'let bad = #broken;',
				'',
			].join('\n'));
			const root = write('main.wgsl', [
				'#include "helper.wgsl"',
				'fn main() {}',
				'',
			].join('\n'));

			// Force tokenization through the compile pipeline (minify).
			expectWgslPlusError(
				() => compile({ input: root, minify: true }),
				{
					message: /Unexpected character: #/,
					file: helper,
					line: 7,
					column: 11,
				},
			);
		});

		test('existing unexpected-character substring still matches', () => {
			expect(() => tokenizeWgsl('let x = 5; $')).toThrow('Unexpected character: $');
		});

		test('bare CR line breaks keep origin file/line aligned with tokenizer', () => {
			// Tokenizer treats bare \r as a newline; origin splitting must match.
			const helper = write('helper.wgsl', 'let a = 0;\rlet b = 0;\n$');
			const root = write('root.wgsl', '#include "helper.wgsl"\n');
			expectWgslPlusError(
				() => compile({ input: root, minify: true }),
				{
					message: /Unexpected character: \$/,
					file: helper,
					line: 3,
					column: 1,
				},
			);
		});

		test('standalone tokenize with bare CR reports the CR-aware line', () => {
			expectWgslPlusError(
				() => tokenizeWgsl('let a = 0;\rlet b = 0;\n$'),
				{
					message: /Unexpected character: \$/,
					line: 3,
					column: 1,
				},
			);
		});
	});

	describe('WgslPlusError export', () => {
		test('is an Error subclass with optional structured fields', () => {
			const err = new WgslPlusError('demo', { file: 'a.wgsl', line: 3, column: 4 });
			expect(err).toBeInstanceOf(Error);
			expect(err).toBeInstanceOf(WgslPlusError);
			expect(err.file).toBe('a.wgsl');
			expect(err.line).toBe(3);
			expect(err.column).toBe(4);
			expect(err.message).toContain('a.wgsl:3:4:');
			expect(err.message).toContain('demo');
		});
	});
});
