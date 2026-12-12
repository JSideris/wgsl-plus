import { advanced, WgslPlusError } from '../src/index';
import { expandMacros } from '../src/tools/preprocessing/macro-expander';
import { processConditionals } from '../src/tools/preprocessing/conditional-processor';
import preprocessWgsl from '../src/tools/preprocessing/preprocess-wgsl';
import { Macro } from '../src/tools/preprocessing/types';
import { SourceOrigin } from '../src/source-origin';

describe('PER-1829 macros are not expanded inside comments', () => {
	let defines: Map<string, Macro>;

	beforeEach(() => {
		defines = new Map<string, Macro>();
		defines.set('FOO', { value: '42' });
		defines.set('BAR', { value: '(x + 1)', params: ['x'] });
		defines.set('ADD', { value: '((a) + (b))', params: ['a', 'b'] });
		defines.set('WIDTH', { value: '800' });
		defines.set('HEIGHT', { value: '600' });
	});

	describe('expandMacros unit cases', () => {
		test('object-like macros in trailing // comments stay verbatim', () => {
			expect(expandMacros('let x = FOO; // FOO should stay FOO', defines)).toBe(
				'let x = 42; // FOO should stay FOO',
			);
		});

		test('protected markers cannot be expanded as macro identifiers', () => {
			defines.set('PROTECTED_REGION_0', { value: '1' });
			expect(expandMacros('let x = 0; // unchanged comment', defines)).toBe(
				'let x = 0; // unchanged comment',
			);
		});

		test('block comments between a function macro and its arguments are preserved', () => {
			expect(expandMacros('ADD /* note */ (1, 2)', defines)).toBe('/* note */((1) + (2))');
			expect(expandMacros('ADD/* one *//* two */(1, 2)', defines)).toBe('/* one *//* two */((1) + (2))');
			expect(expandMacros('ADD "text" (1, 2)', defines)).toBe('ADD "text" (1, 2)');
		});

		test('object-like macros in whole-line // comments stay verbatim', () => {
			expect(expandMacros('// FOO is the answer', defines)).toBe('// FOO is the answer');
		});

		test('object-like macros in inline /* */ comments stay verbatim', () => {
			expect(expandMacros('let x = /* FOO */ 1;', defines)).toBe('let x = /* FOO */ 1;');
			expect(expandMacros('let x = FOO; /* FOO trailing */', defines)).toBe(
				'let x = 42; /* FOO trailing */',
			);
		});

		test('object-like macros in multi-line block comments stay verbatim', () => {
			const input = `/*
 * FOO should stay FOO
 * WIDTH x HEIGHT
 */
let x = FOO;`;
			const expected = `/*
 * FOO should stay FOO
 * WIDTH x HEIGHT
 */
let x = 42;`;
			expect(expandMacros(input, defines)).toBe(expected);
		});

		test('nested WGSL block comments keep macros verbatim', () => {
			const input = 'let x = FOO; /* outer /* FOO */ still FOO */';
			const expected = 'let x = 42; /* outer /* FOO */ still FOO */';
			expect(expandMacros(input, defines)).toBe(expected);
		});

		test('function-like macros in trailing // comments stay verbatim', () => {
			expect(expandMacros('let a = ADD(1, 2); // ADD(3, 4)', defines)).toBe(
				'let a = ((1) + (2)); // ADD(3, 4)',
			);
		});

		test('function-like macros in /* */ comments stay verbatim and do not throw', () => {
			expect(expandMacros('let a = 1; /* BAR(1) ADD(1) */', defines)).toBe(
				'let a = 1; /* BAR(1) ADD(1) */',
			);
			expect(() => expandMacros('let a = 1; // ADD(1)', defines)).not.toThrow();
			expect(expandMacros('let a = 1; // ADD(1)', defines)).toBe('let a = 1; // ADD(1)');
		});

		test('quotes inside comments do not break comment scanning', () => {
			expect(expandMacros("let x = FOO; // don't expand FOO", defines)).toBe(
				"let x = 42; // don't expand FOO",
			);
			expect(expandMacros('let x = FOO; // "FOO" and \'FOO\' stay', defines)).toBe(
				'let x = 42; // "FOO" and \'FOO\' stay',
			);
			expect(expandMacros('let x = FOO; /* don\'t expand FOO */', defines)).toBe(
				"let x = 42; /* don't expand FOO */",
			);
		});

		test('// and /* inside string literals do not start comments', () => {
			expect(expandMacros('let s = "// FOO"; let x = FOO;', defines)).toBe(
				'let s = "// FOO"; let x = 42;',
			);
			expect(expandMacros('let s = "/* FOO */"; let x = FOO;', defines)).toBe(
				'let s = "/* FOO */"; let x = 42;',
			);
			expect(expandMacros("let s = '// FOO'; let x = FOO;", defines)).toBe(
				"let s = '// FOO'; let x = 42;",
			);
			expect(expandMacros('let s = `/* FOO */`; let x = FOO;', defines)).toBe(
				'let s = `/* FOO */`; let x = 42;',
			);
		});

		test('macros inside string literals still stay protected', () => {
			expect(expandMacros('let s = "FOO"; // FOO', defines)).toBe('let s = "FOO"; // FOO');
		});

		test('code outside comments still expands normally', () => {
			expect(expandMacros('let x = FOO + WIDTH;', defines)).toBe('let x = 42 + 800;');
			expect(expandMacros('let a = ADD(WIDTH, HEIGHT);', defines)).toBe(
				'let a = ((800) + (600));',
			);
		});

		test('continuing an open block comment from a prior line skips expansion', () => {
			expect(
				expandMacros('FOO still commented WIDTH', defines, { initialBlockDepth: 1 }),
			).toBe('FOO still commented WIDTH');
			expect(
				expandMacros('FOO */ let x = FOO;', defines, { initialBlockDepth: 1 }),
			).toBe('FOO */ let x = 42;');
		});
	});

	describe('preprocess / processConditionals integration', () => {
		test('trailing // comments keep macros through preprocessWgsl', () => {
			const source = [
				'#define WIDTH 800',
				'let x = WIDTH; // WIDTH should stay WIDTH',
				'',
			].join('\n');

			expect(preprocessWgsl(source)).toContain('let x = 800; // WIDTH should stay WIDTH');
		});

		test('multi-line and nested block comments keep macros across lines', () => {
			const lines = [
				'#define FOO 42',
				'#define BAR 99',
				'/*',
				'FOO should stay FOO',
				'/* nested BAR */',
				'still FOO',
				'*/',
				'let x = FOO;',
			];

			const result = processConditionals(lines, new Map()).join('\n');
			expect(result).toContain('FOO should stay FOO');
			expect(result).toContain('/* nested BAR */');
			expect(result).toContain('still FOO');
			expect(result).toContain('let x = 42;');
			expect(result).not.toMatch(/let x = FOO;/);
		});

		test('function-like macros in comments do not expand via advanced.preprocess', () => {
			const source = [
				'#define ADD(a, b) ((a) + (b))',
				'let a = ADD(1, 2); // ADD(3, 4)',
				'let b = ADD(3, 4); /* ADD(5, 6) */',
				'',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain('let a = ((1) + (2)); // ADD(3, 4)');
			expect(result).toContain('let b = ((3) + (4)); /* ADD(5, 6) */');
		});

		test('apostrophes in trailing comments do not break later expansion', () => {
			const source = [
				'#define FOO 1',
				"let x = FOO; // don't expand FOO",
				'let y = FOO;',
				'',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).toContain("let x = 1; // don't expand FOO");
			expect(result).toContain('let y = 1;');
		});

		test('#define values with trailing comments still sanitize and expand in code', () => {
			const lines = [
				'#define WIDTH 800 // WIDTH in define comment',
				'let x = WIDTH; // WIDTH in use comment',
			];
			expect(processConditionals(lines, new Map())).toEqual([
				'let x = 800; // WIDTH in use comment',
			]);
		});

		test('columnsUnmapped is not set when only a comment would have changed', () => {
			const lines = ['#define FOO 42', 'let x = 1; // FOO'];
			const outOrigins: SourceOrigin[] = [];
			const origins: SourceOrigin[] = [
				{ file: 'shader.wgsl', line: 1 },
				{ file: 'shader.wgsl', line: 2 },
			];

			const result = processConditionals(lines, new Map(), origins, outOrigins);
			expect(result).toEqual(['let x = 1; // FOO']);
			expect(outOrigins).toHaveLength(1);
			expect(outOrigins[0].columnsUnmapped).toBeUndefined();
			expect(outOrigins[0].line).toBe(2);
		});

		test('columnsUnmapped is still set when code outside comments expands', () => {
			const lines = ['#define FOO 42', 'let x = FOO; // FOO'];
			const outOrigins: SourceOrigin[] = [];
			const origins: SourceOrigin[] = [
				{ file: 'shader.wgsl', line: 1 },
				{ file: 'shader.wgsl', line: 2 },
			];

			const result = processConditionals(lines, new Map(), origins, outOrigins);
			expect(result).toEqual(['let x = 42; // FOO']);
			expect(outOrigins[0].columnsUnmapped).toBe(true);
		});

		test('strict unknown-directive errors from PER-1828 still fire outside comments', () => {
			expect(() => advanced.preprocess('#pragma once\nfn main() {}\n')).toThrow(WgslPlusError);
		});
	});
});
