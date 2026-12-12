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

		test('moved block comments after / do not form // line comments', () => {
			defines.set('F', { value: '(x)', params: ['x'] });

			const tight = expandMacros('let x = a/F/* note */(2);', defines);
			expect(tight).not.toMatch(/a\/\//); // must not become a//*
			expect(tight).toContain('/* note */');
			expect(tight).toBe('let x = a/ /* note */(2);');

			const spaced = expandMacros('let x = a / F/* note */(2);', defines);
			expect(spaced).not.toMatch(/a\s+\/\/\*/);
			expect(spaced).toContain('/* note */');
			expect(spaced).toBe('let x = a / /* note */(2);');

			const chained = expandMacros('let x = a/F/* note */(2)/b;', defines);
			expect(chained).not.toMatch(/a\/\//);
			expect(chained).toBe('let x = a/ /* note */(2)/b;');

			const multi = expandMacros('let x = a/F/* one *//* two */(2);', defines);
			expect(multi).not.toMatch(/a\/\//);
			// Adjacent block comments may touch as `*//*`; that is not a line comment.
			expect(multi).toBe('let x = a/ /* one *//* two */(2);');
		});

		test('expansion adjacent to / or * does not merge into comment tokens', () => {
			defines.set('STAR', { value: '*x', params: ['x'] });
			defines.set('SLASH', { value: '/x', params: ['x'] });
			defines.set('ENDSTAR', { value: 'x*', params: ['x'] });

			// `/` + expansion starting with `*` must not become `/*`
			expect(expandMacros('let x = a/STAR(2);', defines)).toBe('let x = a/ *2;');
			expect(expandMacros('let x = a/STAR/* note */(2);', defines)).toBe(
				'let x = a/ /* note */*2;',
			); // space before comment; `*/` then `*2` needs no extra space

			// `*` + expansion starting with `/` must not become `*/`
			expect(expandMacros('let x = a*SLASH(2);', defines)).toBe('let x = a* /2;');

			// Trailing `*` glued to a following `/` would look like a comment closer
			expect(expandMacros('let x = ENDSTAR(2)/b;', defines)).toBe('let x = 2* /b;');
		});

		test('self-referential object-like macros do not block later expansions', () => {
			defines.set('LONG', { value: 'LONG' });
			defines.set('X', { value: '1' });

			expect(expandMacros('let a = LONG; let b = X;', defines)).toBe(
				'let a = LONG; let b = 1;',
			);
		});

		test('self-referential function-like macros do not block later expansions', () => {
			defines.set('LONG', { value: 'LONG(x)', params: ['x'] });
			defines.set('X', { value: '1' });

			expect(expandMacros('LONG(2) + X', defines)).toBe('LONG(2) + 1');
			expect(expandMacros('LONG(2) + ADD(1, 2)', defines)).toBe(
				'LONG(2) + ((1) + (2))',
			);
		});

		test('many object-like macros on one line all expand in full-line passes', () => {
			defines.set('X', { value: '1' });
			const input = Array(150).fill('X').join(' + ');
			const expected = Array(150).fill('1').join(' + ');
			expect(expandMacros(input, defines)).toBe(expected);
		});

		test('many string-producing macros on one line all expand', () => {
			defines.set('MSG', { value: '"FOO"' });
			defines.set('FOO', { value: '42' });
			const input = Array(150).fill('MSG').join(' + ');
			const expected = Array(150).fill('"FOO"').join(' + ');
			expect(expandMacros(input, defines)).toBe(expected);
		});

		test('unchanged function-like invocations still expand macros inside arguments', () => {
			defines.set('F', { value: 'F(x)', params: ['x'] });
			defines.set('X', { value: '1' });

			expect(expandMacros('F(X) + X', defines)).toBe('F(1) + 1');
			expect(expandMacros('F(F(X))', defines)).toBe('F(F(1))');
		});

		test('deferred open-paren does not expand discarded args before the outer call', () => {
			defines.set('F', { value: '1', params: ['x'] });
			defines.set('OPEN', { value: '(' });
			defines.set('BAD', { value: 'x', params: ['x'] });

			expect(expandMacros('F OPEN BAD(1,2))', defines)).toBe('1');
			// Gap block comments between the bare name and deferred `(` are kept,
			// matching F /* note */(…) — BAD must still not expand first.
			expect(expandMacros('F /* note */ OPEN BAD(1,2))', defines)).toBe(
				'/* note */1',
			);
		});

		test('empty intervening macros preserve pending function-like names', () => {
			defines.set('F', { value: '1', params: ['x'] });
			defines.set('EMPTY', { value: '' });
			defines.set('OPEN', { value: '(' });
			defines.set('BAD', { value: 'x', params: ['x'] });

			expect(expandMacros('F EMPTY OPEN BAD(1,2))', defines)).toBe('1');
		});

		test('comment-only intervening macros preserve pending function-like names', () => {
			defines.set('F', { value: '1', params: ['x'] });
			defines.set('COMMENT_ONLY', { value: '/* note */' });
			defines.set('OPEN', { value: '(' });
			defines.set('BAD', { value: 'x', params: ['x'] });

			// Pending stays true across COMMENT_ONLY so BAD is not expanded first;
			// the introduced gap comment is kept like F /* note */(…).
			expect(expandMacros('F COMMENT_ONLY OPEN BAD(1,2))', defines)).toBe(
				'/* note */1',
			);
		});

		test('many parenthesized object-like macros on one line all expand', () => {
			defines.set('X', { value: '(1)' });
			const input = Array(150).fill('X').join(' + ');
			const expected = Array(150).fill('(1)').join(' + ');
			expect(expandMacros(input, defines)).toBe(expected);
		});

		test('parenthesized macros after a bare function-like name all expand', () => {
			defines.set('F', { value: '1', params: ['x'] });
			defines.set('X', { value: '(1)' });
			const input = `F + ${Array(150).fill('X').join(' + ')}`;
			const expected = `F + ${Array(150).fill('(1)').join(' + ')}`;
			expect(expandMacros(input, defines)).toBe(expected);
		});

		test('strings introduced by macro expansion stay protected from later macros', () => {
			defines.set('MSG', { value: '"FOO"' });
			defines.set('FOO', { value: '42' });

			expect(expandMacros('MSG', defines)).toBe('"FOO"');
			expect(expandMacros('let s = MSG;', defines)).toBe('let s = "FOO";');
		});

		test('function-like expansions can introduce protected strings while args still expand', () => {
			defines.set('WRAP', { value: '"FOO" + x', params: ['x'] });
			defines.set('FOO', { value: '42' });

			expect(expandMacros('WRAP(FOO)', defines)).toBe('"FOO" + 42');
		});

		test('comments introduced by macro expansion stay protected from later macros', () => {
			defines.set('NOTE', { value: '1 /* FOO */' });
			defines.set('FOO', { value: '42' });

			expect(expandMacros('NOTE', defines)).toBe('1 /* FOO */');
			expect(expandMacros('let x = NOTE;', defines)).toBe('let x = 1 /* FOO */;');
		});

		test('nested comments from args substituted into comment bodies leave no placeholders', () => {
			defines.set('F', { value: '/* x */ 1', params: ['x'] });

			const result = expandMacros('F(/* hi */)', defines);
			expect(result).not.toMatch(/###/);
			expect(result).toBe('/* /* hi */ */ 1');
		});

		test('line comments introduced by expansion shield the rest of the source line', () => {
			defines.set('NOTE', { value: '// comment' });
			defines.set('FOO', { value: '42' });

			expect(expandMacros('NOTE FOO', defines)).toBe('// comment FOO');
			expect(expandMacros('NOTE FOO', defines)).not.toContain('42');
		});

		test('block comments introduced between a name and ( still allow function-like expansion', () => {
			defines.set('A', { value: 'F /* comment */' });
			defines.set('F', { value: 'x', params: ['x'] });

			expect(expandMacros('A(1)', defines)).toBe('/* comment */1');
		});

		test('trailing / in expansion does not fuse with a following protected comment', () => {
			defines.set('F', { value: 'x/', params: ['x'] });

			// Placeholder hides the leading `/` of `/*` from a naive `#` check.
			expect(expandMacros('F(a)/* note */b', defines)).toBe('a/ /* note */b');
			expect(expandMacros('F(a)/* note */b', defines)).not.toMatch(/a\/\//);

			// Same hazard with a line comment placeholder.
			expect(expandMacros('F(a)// note', defines)).toBe('a/ // note');
			expect(expandMacros('F(a)// note', defines)).not.toMatch(/a\/\/\//);
		});

		test('object-like trailing / does not fuse with a following protected comment', () => {
			defines.set('SLASH', { value: 'a/' });
			expect(expandMacros('SLASH/* note */b', defines)).toBe('a/ /* note */b');
			expect(expandMacros('SLASH/* note */b', defines)).not.toMatch(/a\/\//);
			expect(expandMacros('SLASH// note', defines)).toBe('a/ // note');
		});

		test('leading protected comments stay safe before expansions starting with / or *', () => {
			defines.set('DIV', { value: '/x', params: ['x'] });
			defines.set('STAR', { value: '*x', params: ['x'] });
			defines.set('OBJDIV', { value: '/1' });

			// `*/` then `/` or `*` is fine as separate tokens after the comment closes.
			expect(expandMacros('/* note */DIV(a)', defines)).toBe('/* note *//a');
			expect(expandMacros('/* note */STAR(a)', defines)).toBe('/* note */*a');
			expect(expandMacros('/* note */OBJDIV', defines)).toBe('/* note *//1');

			// But a raw `/` before a leading comment must not become `//` when
			// an expansion is placed after that comment via other macros on the line.
			defines.set('F', { value: 'x/', params: ['x'] });
			expect(expandMacros('F(a)/* c */DIV(b)', defines)).toBe('a/ /* c *//b');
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

		test('preprocess keeps division after F/* note */(2) from becoming //', () => {
			const source = [
				'#define F(x) (x)',
				'let x = a/F/* note */(2);',
				'let y = a/F/* note */(2)/b;',
				'',
			].join('\n');

			const result = advanced.preprocess(source);
			expect(result).not.toMatch(/a\/\//);
			expect(result).toContain('let x = a/ /* note */(2);');
			expect(result).toContain('let y = a/ /* note */(2)/b;');
		});
	});
});
