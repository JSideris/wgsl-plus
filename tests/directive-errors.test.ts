import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { compile, advanced, WgslPlusError } from '../src/index';
import { evaluateExpression } from '../src/tools/preprocessing/evaluator';
import { processConditionals } from '../src/tools/preprocessing/conditional-processor';
import { Macro } from '../src/tools/preprocessing/types';

describe('PER-1828 directive and expression errors', () => {
	let tempDir: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-directive-errors-'));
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
		expected: { message?: RegExp | string; file?: string | RegExp; line?: number },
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
		return err;
	}

	describe('malformed #if / #elif expressions', () => {
		test('empty #if throws WgslPlusError with line', () => {
			expectWgslPlusError(
				() => advanced.preprocess('fn ok() {}\n#if\nfn x() {}\n#endif\n'),
				{
					message: /Malformed|#if|empty/i,
					line: 2,
				},
			);
		});

		test('unbalanced parentheses throw', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#if (1 + 2\nfn x() {}\n#endif\n'),
				{
					message: /Malformed|expression/i,
					line: 1,
				},
			);
		});

		test('missing operand after operator throws', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#if 1 +\nfn x() {}\n#endif\n'),
				{
					message: /Malformed|expression/i,
					line: 1,
				},
			);
		});

		test('leading operator without left operand throws', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#if && 1\nfn x() {}\n#endif\n'),
				{
					message: /Malformed|expression/i,
					line: 1,
				},
			);
		});

		test('unexpected tokens throw', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#if 1 2\nfn x() {}\n#endif\n'),
				{
					message: /Malformed|expression/i,
					line: 1,
				},
			);
		});

		test('invalid token @ throws', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#if @\nfn x() {}\n#endif\n'),
				{
					message: /Malformed|expression/i,
					line: 1,
				},
			);
		});

		test('malformed #elif throws with correct line', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#if 0\n#elif === 1\nfn x() {}\n#endif\n'),
				{
					message: /Malformed|expression/i,
					line: 2,
				},
			);
		});

		test('malformed #if inside #include reports included file and line', () => {
			const helper = write('helper.wgsl', [
				'fn helper_ok() {}',
				'#if (1 + 2',
				'fn bad() {}',
				'#endif',
				'',
			].join('\n'));
			const root = write('root.wgsl', '#include "helper.wgsl"\nfn root() {}\n');

			expectWgslPlusError(
				() => compile({ input: root }),
				{
					message: /Malformed|expression/i,
					file: helper,
					line: 2,
				},
			);
		});

		test('compile does not write output when #if is malformed', () => {
			const input = write('bad.wgsl', '#if 1 +\nfn x() {}\n#endif\n');
			const output = path.join(tempDir, 'out.wgsl');

			expect(() => compile({ input, output })).toThrow(WgslPlusError);
			expect(fs.existsSync(output)).toBe(false);
		});

		test('evaluateExpression throws instead of returning false', () => {
			const defines = new Map<string, Macro>();
			defines.set('VERSION', { value: '2' });

			expect(() => evaluateExpression('', defines)).toThrow();
			expect(() => evaluateExpression('VERSION ==', defines)).toThrow();
			expect(() => evaluateExpression('(VERSION', defines)).toThrow();
			expect(() => evaluateExpression('&&', defines)).toThrow();
			expect(() => evaluateExpression('VERSION == && PLATFORM', defines)).toThrow();
			expect(() => evaluateExpression('(VERSION > 2', defines)).toThrow();
			expect(() => evaluateExpression('VERSION > < 2', defines)).toThrow();
		});
	});

	describe('malformed #ifdef / #ifndef / #define / #undef', () => {
		test('missing macro name on #ifdef throws', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#ifdef\nfn x() {}\n#endif\n'),
				{
					message: /#ifdef|macro name|identifier/i,
					line: 1,
				},
			);
		});

		test('invalid macro name on #ifndef throws', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#ifndef 123\nfn x() {}\n#endif\n'),
				{
					message: /#ifndef|macro name|identifier/i,
					line: 1,
				},
			);
		});

		test('missing macro name on #undef throws', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#undef\nfn x() {}\n'),
				{
					message: /#undef|macro name|identifier/i,
					line: 1,
				},
			);
		});

		test('missing macro name on #define throws', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#define\nfn x() {}\n'),
				{
					message: /#define|macro name|identifier/i,
					line: 1,
				},
			);
		});
	});

	describe('unknown directives', () => {
		test('#error throws Unknown directive with line', () => {
			expectWgslPlusError(
				() => advanced.preprocess('fn ok() {}\n#error foo\n'),
				{
					message: /Unknown directive:\s*#error/,
					line: 2,
				},
			);
		});

		test('#pragma throws Unknown directive', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#pragma once\nfn ok() {}\n'),
				{
					message: /Unknown directive:\s*#pragma/,
					line: 1,
				},
			);
		});

		test('typo #defien throws Unknown directive', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#defien X 1\nfn ok() {}\n'),
				{
					message: /Unknown directive:\s*#defien/,
					line: 1,
				},
			);
		});

		test('bare # throws Unknown directive', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#\nfn ok() {}\n'),
				{
					message: /Unknown directive:\s*#/,
					line: 1,
				},
			);
		});

		test('leftover #include fails cleanly instead of leaking', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#include "never-linked.wgsl"\nfn ok() {}\n'),
				{
					message: /#include|Unknown directive/i,
					line: 1,
				},
			);
		});

		test('malformed #include syntax fails cleanly', () => {
			expectWgslPlusError(
				() => advanced.preprocess('#include missing-quotes\nfn ok() {}\n'),
				{
					message: /#include|Unknown directive/i,
					line: 1,
				},
			);
		});

		test('unknown directive inside #include reports included file and line', () => {
			const helper = write('helper.wgsl', [
				'fn helper_ok() {}',
				'#defien BROKEN 1',
				'fn after() {}',
				'',
			].join('\n'));
			const root = write('root.wgsl', '#include "helper.wgsl"\nfn root() {}\n');

			expectWgslPlusError(
				() => compile({ input: root }),
				{
					message: /Unknown directive:\s*#defien/,
					file: helper,
					line: 2,
				},
			);
		});

		test('compile does not write output for unknown directives', () => {
			const input = write('bad.wgsl', '#pragma once\nfn main() {}\n');
			const output = path.join(tempDir, 'out.wgsl');

			expect(() => compile({ input, output })).toThrow(WgslPlusError);
			expect(fs.existsSync(output)).toBe(false);
		});
	});

	describe('comment safety', () => {
		test('unknown directives inside // comments are preserved', () => {
			const source = [
				'// #defien foo',
				'// #pragma once',
				'// #error boom',
				'fn ok() {}',
			].join('\n');

			expect(advanced.preprocess(source)).toContain('// #defien foo');
			expect(advanced.preprocess(source)).toContain('// #pragma once');
			expect(advanced.preprocess(source)).toContain('// #error boom');
		});

		test('unknown directives inside /* */ comments are preserved', () => {
			const source = [
				'/* #defien foo */',
				'/* #pragma once */',
				'fn ok() {}',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('/* #defien foo */');
			expect(result).toContain('/* #pragma once */');
		});

		test('unknown directives inside multi-line block comments are preserved', () => {
			const source = [
				'/*',
				'#defien foo',
				'#pragma once',
				'#error boom',
				'*/',
				'fn ok() {}',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('#defien foo');
			expect(result).toContain('#pragma once');
			expect(result).toContain('#error boom');
			expect(result).toContain('fn ok() {}');
		});

		test('unknown directives inside nested WGSL block comments are preserved', () => {
			const source = [
				'/* outer /* #pragma once */ still comment',
				'#defien nested 1',
				'*/',
				'fn ok() {}',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('#pragma once');
			expect(result).toContain('#defien nested 1');
			expect(result).toContain('fn ok() {}');
		});
	});

	describe('inactive branch safety', () => {
		test('unknown directives inside #if 0 do not error', () => {
			const source = [
				'#if 0',
				'#pragma foo',
				'#defien BAR 1',
				'#error boom',
				'#endif',
				'fn ok() {}',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('fn ok() {}');
			expect(result).not.toContain('#pragma');
			expect(result).not.toContain('#defien');
			expect(result).not.toContain('#error');
		});

		test('nested conditionals inside inactive branches still track depth', () => {
			const source = [
				'#if 0',
				'#if 1',
				'#pragma nested',
				'#endif',
				'#defien SKIPPED 1',
				'#endif',
				'fn ok() {}',
			].join('\n');

			expect(advanced.preprocess(source)).toContain('fn ok() {}');
		});
	});

	describe('valid expressions still work', () => {
		test('parentheses, logic, comparisons, defined(), arithmetic, and macros', () => {
			const source = [
				'#define VERSION 2',
				'#define FEATURE',
				'#define SCALE 3',
				'#if (VERSION > 1) && (VERSION < 3)',
				'const a: u32 = 1;',
				'#endif',
				'#if defined(FEATURE) || defined(MISSING)',
				'const b: u32 = 2;',
				'#endif',
				'#if !defined(MISSING) && SCALE == 1 + 2',
				'const c: u32 = 3;',
				'#endif',
				'#if VERSION != 1 && VERSION >= 2 && VERSION <= 2',
				'const d: u32 = 4;',
				'#endif',
				'#ifdef FEATURE',
				'const e: u32 = 5;',
				'#endif',
				'#ifndef MISSING',
				'const f: u32 = 6;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('const a: u32 = 1;');
			expect(result).toContain('const b: u32 = 2;');
			expect(result).toContain('const c: u32 = 3;');
			expect(result).toContain('const d: u32 = 4;');
			expect(result).toContain('const e: u32 = 5;');
			expect(result).toContain('const f: u32 = 6;');
		});

		test('#binding and #entrypoint still pass through preprocess', () => {
			const source = [
				'#binding "data"',
				'#entrypoint "main"',
				'fn main() {}',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('#binding "data"');
			expect(result).toContain('#entrypoint "main"');
		});
	});

	describe('string literals in #if expressions', () => {
		test('#if with quoted string throws WgslPlusError', () => {
			for (const expr of ['#if "/*"', '#if "hello"', '#if ""', "#if 'a'"]) {
				expectWgslPlusError(
					() => advanced.preprocess(`${expr}\nconst x: u32 = 1;\n#endif\n`),
					{
						message: /string|Malformed/i,
						line: 1,
					},
				);
			}
		});

		test('string literal introduced via macro expansion throws', () => {
			const cases: Array<{ source: string; line: number }> = [
				{
					source: ['#define X "hello"', '#if X', 'const bad: u32 = 1;', '#endif'].join('\n'),
					line: 2,
				},
				{
					source: ["#define X 'a'", '#if X', 'const bad: u32 = 1;', '#endif'].join('\n'),
					line: 2,
				},
				{
					source: ['#define X "/*"', '#if X', 'const bad: u32 = 1;', '#endif'].join('\n'),
					line: 2,
				},
				{
					source: ['#define X `hi`', '#if X', 'const bad: u32 = 1;', '#endif'].join('\n'),
					line: 2,
				},
				{
					source: [
						'#define X "foo"',
						'#define Y "foo"',
						'#if X == Y',
						'const bad: u32 = 1;',
						'#endif',
					].join('\n'),
					line: 3,
				},
			];

			for (const { source, line } of cases) {
				expectWgslPlusError(
					() => advanced.preprocess(source),
					{
						message: /string|Malformed/i,
						line,
					},
				);
			}

			const defines = new Map<string, Macro>();
			defines.set('X', { value: '"hello"' });
			expect(() => evaluateExpression('X', defines)).toThrow(/string|Malformed/i);
			defines.set('X', { value: "'a'" });
			expect(() => evaluateExpression('X', defines)).toThrow(/string|Malformed/i);
			defines.set('X', { value: '"/*"' });
			expect(() => evaluateExpression('X', defines)).toThrow(/string|Malformed/i);
			defines.set('X', { value: '`hi`' });
			expect(() => evaluateExpression('X', defines)).toThrow(/string|Malformed/i);
		});

		test('backtick-quoted /* in #define does not break directive scanning', () => {
			const source = [
				'#define X `/*`',
				'#if X',
				'const bad: u32 = 1;',
				'#endif',
				'fn ok() {}',
			].join('\n');

			expectWgslPlusError(
				() => advanced.preprocess(source),
				{
					message: /string|Malformed/i,
					line: 2,
				},
			);

			// Directives must not leak into output when the error is caught upstream;
			// compiling via preprocess should throw before emitting leftover #if lines.
			expect(() => advanced.preprocess(source)).toThrow(WgslPlusError);
		});

		test('aliased macro that expands to a string still throws', () => {
			const source = [
				'#define X Y',
				'#define Y "hello"',
				'#if X',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			expectWgslPlusError(
				() => advanced.preprocess(source),
				{
					message: /string|Malformed/i,
					line: 3,
				},
			);

			const defines = new Map<string, Macro>();
			defines.set('X', { value: 'Y' });
			defines.set('Y', { value: '"hello"' });
			expect(() => evaluateExpression('X', defines)).toThrow(/string|Malformed/i);
		});

		test('string literal #if inside include reports file and line', () => {
			const helper = write('helper.wgsl', [
				'fn helper_ok() {}',
				'#if "hello"',
				'fn bad() {}',
				'#endif',
				'',
			].join('\n'));
			const root = write('root.wgsl', '#include "helper.wgsl"\nfn root() {}\n');

			expectWgslPlusError(
				() => compile({ input: root }),
				{
					message: /string|Malformed/i,
					file: helper,
					line: 2,
				},
			);
		});
	});

	describe('macro expansion recursion and size guards', () => {
		test('self-referential #define X X+X terminates without OOM', () => {
			const source = [
				'#define X X+X',
				'#if X',
				'const kept: u32 = 1;',
				'#else',
				'const other: u32 = 1;',
				'#endif',
				'fn ok() {}',
			].join('\n');

			// Must terminate quickly (recursion paint or equivalent), not explode.
			const result = advanced.preprocess(source);
			expect(result).toContain('fn ok() {}');
			expect(result).not.toMatch(/X\+X\+X/);
		});

		test('mutual recursion #define A B / #define B A terminates without OOM', () => {
			const source = [
				'#define A B',
				'#define B A',
				'#if A',
				'const kept: u32 = 1;',
				'#endif',
				'fn ok() {}',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('fn ok() {}');
		});

		test('non-cyclic exponential macro chain hits expansion length limit', () => {
			const lines: string[] = ['#define M0 1+1'];
			for (let i = 1; i <= 20; i++) {
				lines.push(`#define M${i} M${i - 1}+M${i - 1}`);
			}
			lines.push('#if M20', 'const bad: u32 = 1;', '#endif');

			expectWgslPlusError(
				() => advanced.preprocess(lines.join('\n')),
				{
					message: /maximum length|Macro expansion|too large/i,
				},
			);
		});

		test('many occurrences of a large macro hit the length limit incrementally', () => {
			// Compact source whose naive replace() would allocate ~80MB before rejecting.
			const chunk = '9'.repeat(8191);
			const occurrences = 10000;
			const defines = new Map<string, Macro>();
			defines.set('BIG', { value: chunk });
			const expr = Array(occurrences).fill('BIG').join('+');

			const started = Date.now();
			expect(() => evaluateExpression(expr, defines)).toThrow(/maximum length|Macro expansion/i);
			const elapsed = Date.now() - started;

			// Must reject after only a few fragments (~9 * 8191 > 64KiB), without
			// building the full ~82MB expanded string via String.replace().
			expect(elapsed).toBeLessThan(100);
		});

		test('hex literal is not partially expanded by a matching macro', () => {
			// `#define xFF 0` must not rewrite `0xFF` into `00`.
			const source = [
				'#define xFF 0',
				'#if 0xFF',
				'const ok: u32 = 1;',
				'#else',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('const ok: u32 = 1;');
			expect(result).not.toContain('const bad: u32 = 1;');
		});

		test('aliased hex literal is not partially expanded when stored in a macro', () => {
			// #define value expansion must keep `0xFF` intact, not rewrite via xFF.
			const source = [
				'#define xFF 0',
				'#define HEX 0xFF',
				'#if HEX',
				'const ok: u32 = 1;',
				'#else',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('const ok: u32 = 1;');
			expect(result).not.toContain('const bad: u32 = 1;');
		});

		test('integer suffix is not expanded as a standalone macro', () => {
			// Without a word boundary, `#define u 1` rewrites `0u` into `01` (true).
			// With a boundary, `0u` is left intact and eval rejects the suffix.
			const source = [
				'#define u 1',
				'#if 0u',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			expect(() => advanced.preprocess(source)).toThrow(/Malformed preprocessor expression/i);
		});

		test('aliased integer suffix is not expanded when stored in a macro', () => {
			// expandMacros must not rewrite `0u` into `01` while storing VALUE.
			const source = [
				'#define u 1',
				'#define VALUE 0u',
				'#if VALUE',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			expect(() => advanced.preprocess(source)).toThrow(/Malformed preprocessor expression/i);
		});

		test('exponent marker inside a float literal is not expanded', () => {
			// Without a word boundary, `#define e5 9` rewrites `1e5` into `19`.
			const source = [
				'#define e5 9',
				'#if 1e5 == 100000',
				'const ok: u32 = 1;',
				'#else',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('const ok: u32 = 1;');
			expect(result).not.toContain('const bad: u32 = 1;');
		});

		test('legitimate numeric alias chain still evaluates', () => {
			const source = [
				'#define X Y',
				'#define Y 3',
				'#if X == 3',
				'const ok: u32 = 1;',
				'#else',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('const ok: u32 = 1;');
			expect(result).not.toContain('const bad: u32 = 1;');
		});

		test('legitimate string alias chain still throws', () => {
			const source = [
				'#define X Y',
				'#define Y "hello"',
				'#if X',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			expectWgslPlusError(
				() => advanced.preprocess(source),
				{
					message: /string|Malformed/i,
					line: 3,
				},
			);
		});
	});

	describe('comments stripped from #define values', () => {
		test('trailing // in #define does not pollute dependent macro values', () => {
			const source = [
				'#define X 1 // comment',
				'#define Y X + 1',
				'#if Y == 2',
				'const ok: u32 = 1;',
				'#else',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('const ok: u32 = 1;');
			expect(result).not.toContain('const bad: u32 = 1;');
		});

		test('nested block comments in #define do not pollute dependent macro values', () => {
			const source = [
				'#define X 1 /* outer /* inner */ */',
				'#define Y X + 1',
				'#if Y == 2',
				'const ok: u32 = 1;',
				'#else',
				'const bad: u32 = 1;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('const ok: u32 = 1;');
			expect(result).not.toContain('const bad: u32 = 1;');
		});

		test('quoted /* in #define inside inactive branch still works', () => {
			const source = [
				'#if 0',
				'#define TEXT "/*"',
				'#endif',
				'fn ok() {}',
			].join('\n');

			expect(advanced.preprocess(source)).toBe('fn ok() {}');
		});

		test('stored #define values have comments stripped before dependent expansion', () => {
			const defines = new Map<string, Macro>();
			processConditionals([
				'#define X 1 /* outer /* inner */ */',
				'#define Y X + 1',
			], defines);

			expect(defines.get('X')?.value).toMatch(/^1\s*$/);
			expect(defines.get('Y')?.value).toMatch(/^1\s*\+\s*1\s*$/);
			expect(defines.get('Y')?.value).not.toMatch(/\/\*|\/\//);
		});
	});

	describe('comments inside macro expansions', () => {
		test('#define X with nested block comment evaluates in #if X', () => {
			const source = [
				'#define X 1 /* outer /* inner */ */',
				'#if X',
				'const ok: u32 = 1;',
				'#endif',
			].join('\n');

			expect(advanced.preprocess(source)).toContain('const ok: u32 = 1;');

			const defines = new Map<string, Macro>();
			defines.set('X', { value: '1 /* outer /* inner */ */' });
			expect(evaluateExpression('X', defines)).toBe(true);
		});

		test('#define X with block comment compares equal to 1', () => {
			const source = [
				'#define X 1 /* comment */',
				'#if X == 1',
				'const ok: u32 = 1;',
				'#endif',
			].join('\n');

			expect(advanced.preprocess(source)).toContain('const ok: u32 = 1;');

			const defines = new Map<string, Macro>();
			defines.set('X', { value: '1 /* comment */' });
			expect(evaluateExpression('X == 1', defines)).toBe(true);
		});

		test('#define X with // comment does not swallow rest of #if expression', () => {
			const source = [
				'#define X 1 // trailing comment',
				'#if X + 1 == 2',
				'const ok: u32 = 1;',
				'#else',
				'const bad: u32 = 1;',
				'#endif',
				'#if X + 1 == 3',
				'const wrong: u32 = 1;',
				'#else',
				'const also_ok: u32 = 1;',
				'#endif',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('const ok: u32 = 1;');
			expect(result).not.toContain('const bad: u32 = 1;');
			expect(result).toContain('const also_ok: u32 = 1;');
			expect(result).not.toContain('const wrong: u32 = 1;');

			const defines = new Map<string, Macro>();
			defines.set('X', { value: '1 // trailing comment' });
			expect(evaluateExpression('X + 1 == 2', defines)).toBe(true);
			expect(evaluateExpression('X + 1 == 3', defines)).toBe(false);
			expect(evaluateExpression('X == 1', defines)).toBe(true);
		});
	});

	describe('defined() inside expression comments', () => {
		test('#if 1 /* defined */ evaluates true without throwing', () => {
			const source = [
				'#if 1 /* defined */',
				'const ok: u32 = 1;',
				'#endif',
			].join('\n');

			expect(advanced.preprocess(source)).toContain('const ok: u32 = 1;');
			expect(evaluateExpression('1 /* defined */', new Map())).toBe(true);
		});

		test('#if 1 /* defined() */ evaluates true without throwing', () => {
			const source = [
				'#if 1 /* defined() */',
				'const ok: u32 = 1;',
				'#endif',
			].join('\n');

			expect(advanced.preprocess(source)).toContain('const ok: u32 = 1;');
			expect(evaluateExpression('1 /* defined() */', new Map())).toBe(true);
		});

		test('#if 1 /* outer /* defined */ */ evaluates true without throwing', () => {
			const source = [
				'#if 1 /* outer /* defined */ */',
				'const ok: u32 = 1;',
				'#endif',
			].join('\n');

			expect(advanced.preprocess(source)).toContain('const ok: u32 = 1;');
			expect(evaluateExpression('1 /* outer /* defined */ */', new Map())).toBe(true);
		});

		test('#if 1 // defined() evaluates true without throwing', () => {
			const source = [
				'#if 1 // defined()',
				'const ok: u32 = 1;',
				'#endif',
			].join('\n');

			expect(advanced.preprocess(source)).toContain('const ok: u32 = 1;');
			expect(evaluateExpression('1 // defined()', new Map())).toBe(true);
		});

		test('#if 0 && defined() still throws with accurate file and line', () => {
			expectWgslPlusError(
				() => advanced.preprocess('fn before() {}\n#if 0 && defined()\nfn x() {}\n#endif\n'),
				{
					message: /defined|Malformed/i,
					line: 2,
				},
			);
		});

		test('#if 1 /* unterminated throws with accurate file and line', () => {
			expectWgslPlusError(
				() => advanced.preprocess('fn before() {}\n#if 1 /* unterminated\nfn x() {}\n#endif\n'),
				{
					message: /comment|unterminated|Malformed/i,
					line: 2,
				},
			);
		});
	});

	describe('CLI exits non-zero without writing output', () => {
		test('malformed #if causes non-zero exit and no output file', () => {
			const input = write('cli-bad.wgsl', '#if 1 +\nfn main() {}\n#endif\n');
			const output = path.join(tempDir, 'cli-out.wgsl');
			const cliPath = path.resolve(__dirname, '../dist/cli.js');

			let exitCode = 0;
			try {
				execFileSync(process.execPath, [cliPath, input, '-o', output], {
					encoding: 'utf8',
					stdio: ['pipe', 'pipe', 'pipe'],
				});
			} catch (error) {
				const err = error as { status?: number };
				exitCode = err.status ?? 0;
			}

			expect(exitCode).not.toBe(0);
			expect(fs.existsSync(output)).toBe(false);
		});

		test('unknown directive causes non-zero exit and no output file', () => {
			const input = write('cli-unknown.wgsl', '#defien X 1\nfn main() {}\n');
			const output = path.join(tempDir, 'cli-unknown-out.wgsl');
			const cliPath = path.resolve(__dirname, '../dist/cli.js');

			let exitCode = 0;
			try {
				execFileSync(process.execPath, [cliPath, input, '-o', output], {
					encoding: 'utf8',
					stdio: ['pipe', 'pipe', 'pipe'],
				});
			} catch (error) {
				const err = error as { status?: number };
				exitCode = err.status ?? 0;
			}

			expect(exitCode).not.toBe(0);
			expect(fs.existsSync(output)).toBe(false);
		});
	});
});
