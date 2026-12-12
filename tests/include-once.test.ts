import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { advanced, compile, WgslPlusError } from '../src/index';
import { linkWithOrigins } from '../src/tools/link';

describe('PER-1830 include-once guard', () => {
	let tempDir: string;

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-include-once-'));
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

	function countOccurrences(haystack: string, needle: string): number {
		let count = 0;
		let index = 0;
		while (true) {
			const found = haystack.indexOf(needle, index);
			if (found === -1) {
				return count;
			}
			count += 1;
			index = found + needle.length;
		}
	}

	function expectWgslPlusError(
		fn: () => unknown,
		expected: { message?: RegExp | string; file?: string; line?: number },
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
			expect(err.file).toBe(expected.file);
			expect(err.message).toContain(expected.file);
		}
		if (expected.line !== undefined) {
			expect(err.line).toBe(expected.line);
			expect(err.message).toMatch(new RegExp(`(^|[^0-9])${expected.line}([^0-9]|$)`));
		}
		return err;
	}

	test('diamond include emits shared file exactly once in first-seen order', () => {
		const common = write('common.wgsl', 'fn common() {}\n');
		const a = write('a.wgsl', '#include "common.wgsl"\nfn a() {}\n');
		const b = write('b.wgsl', '#include "common.wgsl"\nfn b() {}\n');
		const main = write(
			'main.wgsl',
			'#include "a.wgsl"\n#include "b.wgsl"\nfn main() {}\n',
		);

		const result = advanced.link([main]);

		expect(countOccurrences(result, 'fn common()')).toBe(1);
		expect(countOccurrences(result, 'fn a()')).toBe(1);
		expect(countOccurrences(result, 'fn b()')).toBe(1);
		expect(countOccurrences(result, 'fn main()')).toBe(1);
		expect(result.indexOf('fn common()')).toBeLessThan(result.indexOf('fn a()'));
		expect(result.indexOf('fn a()')).toBeLessThan(result.indexOf('fn b()'));
		expect(result.indexOf('fn b()')).toBeLessThan(result.indexOf('fn main()'));
		expect(result).not.toContain('#include');
		void common;
	});

	test('repeated #include of the same file in one source emits it once', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write(
			'main.wgsl',
			'#include "common.wgsl"\n#include "common.wgsl"\nfn main() {}\n',
		);

		const result = advanced.link([main]);

		expect(countOccurrences(result, 'fn common()')).toBe(1);
		expect(result).toContain('fn main()');
		expect(result).not.toContain('#include');
	});

	test('inactive include does not suppress a later active include', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write(
			'main.wgsl',
			'#if 0\n#include "common.wgsl"\n#endif\n#include "common.wgsl"\nfn main() { common(); }\n',
		);
		const result = compile({ input: main });
		expect(countOccurrences(result.code, 'fn common()')).toBe(1);
		expect(result.code).toContain('fn main()');
	});

	test('active-first conditional include still emits the file only once', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write(
			'main.wgsl',
			'#if 1\n#include "common.wgsl"\n#endif\n#include "common.wgsl"\nfn main() { common(); }\n',
		);
		const result = compile({ input: main });
		expect(countOccurrences(result.code, 'fn common()')).toBe(1);
		expect(result.code).toContain('fn main()');
	});

	test.each([0, 1])(
		'mutually exclusive includes emit the active copy (condition %i)',
		(condition) => {
			write('common.wgsl', 'fn common() {}\n');
			const main = write(
				'main.wgsl',
				`#if ${condition}\n#include "common.wgsl"\n#else\n#include "common.wgsl"\n#endif\nfn main() {}\n`,
			);
			const result = compile({ input: main });
			expect(countOccurrences(result.code, 'fn common()')).toBe(1);
			expect(result.code).toContain('fn main()');
		},
	);

	test.each([true, false])(
		'mutually exclusive #ifdef USE_A includes emit common once (defined=%s)',
		(defined) => {
			write('common.wgsl', 'fn common() {}\n');
			const lines = defined ? ['#define USE_A'] : [];
			lines.push(
				'#ifdef USE_A',
				'#include "common.wgsl"',
				'#else',
				'#include "common.wgsl"',
				'#endif',
				'fn main() {}',
				'',
			);
			const main = write('main.wgsl', lines.join('\n'));
			const result = compile({ input: main });
			expect(countOccurrences(result.code, 'fn common()')).toBe(1);
		},
	);

	test.each([true, false])(
		'mutually exclusive #ifndef / #elif includes emit common once (defined=%s)',
		(defined) => {
			write('common.wgsl', 'fn common() {}\n');
			const lines = defined ? ['#define FEATURE 1'] : ['#define FEATURE 0'];
			lines.push(
				'#ifndef FEATURE',
				'#include "common.wgsl"',
				'#elif FEATURE',
				'#include "common.wgsl"',
				'#else',
				'#include "common.wgsl"',
				'#endif',
				'fn main() {}',
				'',
			);
			const main = write('main.wgsl', lines.join('\n'));
			const result = compile({ input: main });
			expect(countOccurrences(result.code, 'fn common()')).toBe(1);
		},
	);

	test('nested conditionals with inactive outer branch still allow a later include', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write(
			'main.wgsl',
			[
				'#if 0',
				'#if 1',
				'#include "common.wgsl"',
				'#endif',
				'#endif',
				'#include "common.wgsl"',
				'fn main() {}',
				'',
			].join('\n'),
		);
		const result = compile({ input: main });
		expect(countOccurrences(result.code, 'fn common()')).toBe(1);
	});

	test('define inside an included file can enable a later conditional include', () => {
		write('defs.wgsl', '#define NEED_COMMON\n');
		write('common.wgsl', 'fn common() {}\n');
		const main = write(
			'main.wgsl',
			[
				'#include "defs.wgsl"',
				'#ifdef NEED_COMMON',
				'#include "common.wgsl"',
				'#endif',
				'fn main() {}',
				'',
			].join('\n'),
		);
		const result = compile({ input: main });
		expect(countOccurrences(result.code, 'fn common()')).toBe(1);
	});

	test('deep double-include chain under #if 1 stays linear (no exponential expansion)', () => {
		const depth = 21;
		write(`f${depth}.wgsl`, 'fn leaf() {}\n');
		for (let i = depth - 1; i >= 0; i--) {
			write(
				`f${i}.wgsl`,
				`#include "f${i + 1}.wgsl"\n#include "f${i + 1}.wgsl"\nfn f${i}() {}\n`,
			);
		}
		const root = write('root.wgsl', '#if 1\n#include "f0.wgsl"\n#endif\nfn root() {}\n');

		const started = Date.now();
		const result = compile({ input: root });
		const elapsedMs = Date.now() - started;

		expect(elapsedMs).toBeLessThan(5000);
		expect(countOccurrences(result.code, 'fn leaf()')).toBe(1);
		expect(countOccurrences(result.code, 'fn f0()')).toBe(1);
		expect(countOccurrences(result.code, 'fn root()')).toBe(1);
		// Output size must stay O(depth), not O(2^depth).
		expect(result.code.length).toBeLessThan(50_000);
	});

	test('link skips inactive includes without dropping a later active include', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write(
			'main.wgsl',
			'#if 0\n#include "common.wgsl"\n#endif\n#include "common.wgsl"\nfn main() {}\n',
		);

		const linked = advanced.link([main]);

		expect(countOccurrences(linked, 'fn common()')).toBe(1);
		expect(linked).toContain('#if 0');
		expect(linked).toContain('#endif');
		expect(linked).toContain('fn main()');
		expect(linked).not.toContain('#include');
	});

	test('relative path variants resolve to the same canonical file', () => {
		write('common.wgsl', 'fn common() {}\n');
		fs.mkdirSync(path.join(tempDir, 'sub'));
		const main = write(
			'main.wgsl',
			[
				'#include "common.wgsl"',
				'#include "./common.wgsl"',
				'#include "sub/../common.wgsl"',
				'fn main() {}',
				'',
			].join('\n'),
		);

		const result = advanced.link([main]);

		expect(countOccurrences(result, 'fn common()')).toBe(1);
		expect(result).toContain('fn main()');
	});

	test('backslash-separated relative include aliases the same file as forward slashes', () => {
		write('common.wgsl', 'fn common() {}\n');
		fs.mkdirSync(path.join(tempDir, 'nested'), { recursive: true });
		const main = write(
			'nested/main.wgsl',
			[
				'#include "../common.wgsl"',
				'#include "..\\common.wgsl"',
				'fn main() {}',
				'',
			].join('\n'),
		);

		const result = advanced.link([main]);

		expect(countOccurrences(result, 'fn common()')).toBe(1);
		expect(result).toContain('fn main()');
	});

	test('second top-level entry already pulled in by the first is not re-emitted', () => {
		const shared = write('shared.wgsl', 'fn shared() {}\n');
		const root = write('root.wgsl', '#include "shared.wgsl"\nfn root() {}\n');

		const result = advanced.link([root, shared]);

		expect(countOccurrences(result, 'fn shared()')).toBe(1);
		expect(result).toContain('fn root()');
		expect(result.indexOf('fn shared()')).toBeLessThan(result.indexOf('fn root()'));
	});

	test('circular a -> b -> a still throws WgslPlusError with file and line', () => {
		const a = write(
			'a.wgsl',
			['fn a_start() {}', '#include "b.wgsl"', ''].join('\n'),
		);
		const b = write(
			'b.wgsl',
			['// bounce', '// again', '#include "a.wgsl"', ''].join('\n'),
		);

		const err = expectWgslPlusError(
			() => advanced.link([a]),
			{
				message: /Circular dependency detected/,
				file: b,
				line: 3,
			},
		);
		expect(err.message).toMatch(/a\.wgsl.*b\.wgsl.*a\.wgsl|Circular dependency detected/);
	});

	test('self-include throws WgslPlusError with file and line', () => {
		const a = write(
			'a.wgsl',
			['fn before() {}', '#include "a.wgsl"', 'fn after() {}', ''].join('\n'),
		);

		expectWgslPlusError(
			() => advanced.link([a]),
			{
				message: /Circular dependency detected/,
				file: a,
				line: 2,
			},
		);
	});

	test('circular include message includes the cycle chain', () => {
		const a = write('a.wgsl', '#include "b.wgsl"\n');
		const b = write('b.wgsl', '#include "a.wgsl"\n');

		const err = expectWgslPlusError(
			() => advanced.link([a]),
			{
				message: /Circular dependency detected/,
				file: b,
				line: 1,
			},
		);
		expect(err.message).toMatch(/a\.wgsl\s*->\s*b\.wgsl\s*->\s*a\.wgsl/);
	});

	test('consecutive link calls do not share include-once state', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write('main.wgsl', '#include "common.wgsl"\nfn main() {}\n');

		const first = advanced.link([main]);
		const second = advanced.link([main]);

		expect(countOccurrences(first, 'fn common()')).toBe(1);
		expect(countOccurrences(second, 'fn common()')).toBe(1);
		expect(first).toContain('fn main()');
		expect(second).toContain('fn main()');
	});

	test('consecutive compile calls do not share include-once state', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write('main.wgsl', '#include "common.wgsl"\nfn main() {}\n');
		const outA = path.join(tempDir, 'out-a.wgsl');
		const outB = path.join(tempDir, 'out-b.wgsl');

		const first = compile({ input: main, output: outA });
		const second = compile({ input: main, output: outB });

		expect(countOccurrences(first.code, 'fn common()')).toBe(1);
		expect(countOccurrences(second.code, 'fn common()')).toBe(1);
		expect(first.code).toContain('fn main()');
		expect(second.code).toContain('fn main()');
	});

	test('line-origin tracking stays accurate after a skipped duplicate #include', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write(
			'main.wgsl',
			[
				'#include "common.wgsl"',
				'#include "common.wgsl"',
				'#if',
				'fn after() {}',
				'#endif',
				'',
			].join('\n'),
		);

		expectWgslPlusError(
			() =>
				compile({
					input: main,
					output: path.join(tempDir, 'out.wgsl'),
				}),
			{
				message: /Malformed preprocessor expression|empty condition/i,
				file: main,
				line: 3,
			},
		);
	});

	test('linkWithOrigins omits duplicate include lines and keeps later origins', () => {
		write('common.wgsl', 'fn common() {}\n');
		const main = write(
			'main.wgsl',
			[
				'#include "common.wgsl"',
				'#include "./common.wgsl"',
				'fn after_skip() {}',
				'',
			].join('\n'),
		);

		const linked = linkWithOrigins([main]);

		expect(countOccurrences(linked.code, 'fn common()')).toBe(1);
		expect(linked.code).toContain('fn after_skip()');
		expect(linked.origins).toHaveLength(linked.code.split('\n').length);

		const afterOrigin = linked.origins.find((_, index) =>
			linked.code.split('\n')[index]?.includes('fn after_skip()'),
		);
		expect(afterOrigin).toEqual({ file: path.resolve(main), line: 3 });
	});

	test('compile diamond include still emits shared helper once', () => {
		write('common.wgsl', 'fn common() {}\n');
		write('a.wgsl', '#include "common.wgsl"\nfn a() {}\n');
		write('b.wgsl', '#include "common.wgsl"\nfn b() {}\n');
		const main = write(
			'main.wgsl',
			'#include "a.wgsl"\n#include "b.wgsl"\nfn main() {}\n',
		);
		const output = path.join(tempDir, 'compiled.wgsl');

		const result = compile({ input: main, output });

		expect(countOccurrences(result.code, 'fn common()')).toBe(1);
		expect(result.code).toContain('fn a()');
		expect(result.code).toContain('fn b()');
		expect(result.code).toContain('fn main()');
	});
});
