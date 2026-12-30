import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { advanced, compile, WgslPlusError } from '../../src/index';
import type { SourceOrigin } from '../../src/source-origin';
import generateOutput from '../../src/tools/generate-output';
import { linkWithOrigins } from '../../src/tools/link';
import preprocessWgsl from '../../src/tools/preprocessing/preprocess-wgsl';
import {
	createHomeDemoFixtures,
	DEFAULT_HOME_DEMO_STATE,
	HOME_DEMO_FILES,
	runHomeDemo,
	type HomeDemoFile,
} from '../home-demo';
import defaultLinkInMemory, {
	linkInMemory,
	linkInMemoryWithOrigins,
	normalizeVirtualPath,
	resolveVirtualIncludePath,
} from '../utils/browser-link';
import defaultWrapOutput, {
	escapeTemplateLiteral,
	generateOutputInBrowser,
	wrapOutput,
	type BrowserExportType,
	type BrowserOutputFormat,
} from '../utils/wrap-output';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(REPO_ROOT, 'site');

interface ExpectedWgslPlusError {
	message: RegExp | string;
	file?: string;
	line?: number;
}

function countOccurrences(haystack: string, needle: string): number {
	if (needle.length === 0) {
		return 0;
	}
	let count = 0;
	let index = 0;
	while ((index = haystack.indexOf(needle, index)) !== -1) {
		count += 1;
		index += needle.length;
	}
	return count;
}

function extractUrls(html: string): string[] {
	const urls: string[] = [];
	const regex = /\b(?:href|src)="([^"]+)"/g;
	let match: RegExpExecArray | null;
	while ((match = regex.exec(html)) !== null) {
		urls.push(match[1]);
	}
	return urls;
}

function normalizeNodeOrigins(
	origins: readonly SourceOrigin[],
	rootDir: string,
): SourceOrigin[] {
	return origins.map((origin) => ({
		file: path.relative(rootDir, origin.file).replace(/\\/g, '/'),
		line: origin.line,
	}));
}

function captureWgslPlusError(fn: () => unknown): WgslPlusError {
	let caught: unknown;
	try {
		fn();
	} catch (err: unknown) {
		caught = err;
	}
	expect(caught).toBeInstanceOf(WgslPlusError);
	return caught as WgslPlusError;
}

function expectWgslPlusError(
	fn: () => unknown,
	expected: ExpectedWgslPlusError,
): WgslPlusError {
	const err = captureWgslPlusError(fn);
	if (typeof expected.message === 'string') {
		expect(err.message).toContain(expected.message);
	} else {
		expect(err.message).toMatch(expected.message);
	}
	if ('file' in expected) {
		expect(err.file).toBe(expected.file);
	}
	if ('line' in expected) {
		expect(err.line).toBe(expected.line);
	}
	if (expected.file !== undefined) {
		const expectedLocation =
			expected.line !== undefined
				? `${expected.file}:${expected.line}`
				: expected.file;
		expect(err.message).toContain(expectedLocation);
	}
	return err;
}

function stripLocationPrefix(message: string): string {
	const colonSpace = message.indexOf(': ');
	return colonSpace === -1 ? message : message.slice(colonSpace + 2);
}

describe('Phase 3 browser utility parity and homepage contracts', () => {
	let tempDir = '';

	beforeEach(() => {
		tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-browser-utils-'));
	});

	afterEach(() => {
		if (tempDir) {
			fs.rmSync(tempDir, { recursive: true, force: true });
			tempDir = '';
		}
	});

	function diskPath(virtualPath: string): string {
		const normalized = normalizeVirtualPath(virtualPath);
		const parts = normalized.split('/').filter((segment) => segment.length > 0);
		return path.join(tempDir, ...parts);
	}

	function materializeFixtures(files: Record<string, string>): (virtualPath: string) => string {
		const keys = Object.keys(files);
		for (let i = 0; i < keys.length; i += 1) {
			const virtualPath = keys[i];
			const target = diskPath(virtualPath);
			fs.mkdirSync(path.dirname(target), { recursive: true });
			fs.writeFileSync(target, files[virtualPath], 'utf8');
		}
		return diskPath;
	}

	function assertLinkerErrorParity(
		files: Record<string, string>,
		entryFile: string,
		expectedMessage: RegExp | string,
		expectedFile: string,
		expectedLine?: number,
	): void {
		const toDisk = materializeFixtures(files);
		const browserErr = expectWgslPlusError(
			() => linkInMemory(files, entryFile),
			{
				message: expectedMessage,
				file: expectedFile,
				line: expectedLine,
			},
		);
		const nodeErr = expectWgslPlusError(
			() => advanced.link([toDisk(entryFile)]),
			{
				message: expectedMessage,
				file: toDisk(expectedFile),
				line: expectedLine,
			},
		);

		expect(browserErr.line).toBe(nodeErr.line);
		expect(browserErr.file).toBe(
			path.relative(tempDir, nodeErr.file ?? '').replace(/\\/g, '/'),
		);

		const normalizedNodeBody = stripLocationPrefix(nodeErr.message)
			.split(toDisk(expectedFile))
			.join(expectedFile);
		const browserBody = stripLocationPrefix(browserErr.message);
		expect(browserBody).toBe(normalizedNodeBody);
	}

	describe('Group 1: browser-link.ts parity — success fixtures', () => {
		test('default export matches linkInMemory', () => {
			expect(defaultLinkInMemory).toBe(linkInMemory);
		});

		test('normalizeVirtualPath handles backslashes, dot segments, relative .., and rooted clamping', () => {
			expect(normalizeVirtualPath('sub\\leaf.wgsl')).toBe('sub/leaf.wgsl');
			expect(normalizeVirtualPath('./common.wgsl')).toBe('common.wgsl');
			expect(normalizeVirtualPath('a//./b/./c.wgsl')).toBe('a/b/c.wgsl');
			expect(normalizeVirtualPath('sub/../common.wgsl')).toBe('common.wgsl');
			expect(normalizeVirtualPath('a/b/../../c.wgsl')).toBe('c.wgsl');
			expect(normalizeVirtualPath('../common.wgsl')).toBe('../common.wgsl');
			expect(normalizeVirtualPath('../../a.wgsl')).toBe('../../a.wgsl');
			expect(normalizeVirtualPath('/../common.wgsl')).toBe('/common.wgsl');
			expect(normalizeVirtualPath('/')).toBe('/');
			expect(normalizeVirtualPath('/a/..')).toBe('/');
			expect(normalizeVirtualPath('')).toBe('');
			expect(normalizeVirtualPath('.')).toBe('');
		});

		test('resolveVirtualIncludePath resolves sibling, parent, backslash, and rooted paths', () => {
			expect(resolveVirtualIncludePath('main.wgsl', 'common.wgsl')).toBe('common.wgsl');
			expect(
				resolveVirtualIncludePath('common/shadows.wgsl', 'lighting.wgsl'),
			).toBe('common/lighting.wgsl');
			expect(
				resolveVirtualIncludePath('nested/main.wgsl', '..\\common.wgsl'),
			).toBe('common.wgsl');
			expect(
				resolveVirtualIncludePath('sub/mid.wgsl', '../shared/leaf.wgsl'),
			).toBe('shared/leaf.wgsl');
			expect(
				resolveVirtualIncludePath('sub/main.wgsl', '/common/lighting.wgsl'),
			).toBe('/common/lighting.wgsl');
			expect(resolveVirtualIncludePath('/main.wgsl', 'common.wgsl')).toBe(
				'/common.wgsl',
			);
		});

		test('accepts both ReadonlyMap<string, string> and Record<string, string> with normalized keys', () => {
			const commonSrc = 'fn helper() -> f32 { return 1.0; }';
			const mainSrc = '#include "../common.wgsl"\nfn main() -> f32 { return helper(); }';

			const recordResult = linkInMemory(
				{
					'./common.wgsl': commonSrc,
					'sub\\main.wgsl': mainSrc,
				},
				'sub/main.wgsl',
			);
			const mapInput: ReadonlyMap<string, string> = new Map<string, string>([
				['./common.wgsl', commonSrc],
				['sub\\main.wgsl', mainSrc],
			]);
			const mapResult = linkInMemory(mapInput, 'sub/main.wgsl');

			expect(mapResult).toBe(recordResult);
			expect(mapResult).toContain('fn helper()');
			expect(mapResult).toContain('fn main()');
		});

		test('standalone file matches advanced.link and linkWithOrigins across LF, CRLF, and bare CR', () => {
			const lineEndings: Array<{ name: string; eol: string }> = [
				{ name: 'LF', eol: '\n' },
				{ name: 'CRLF', eol: '\r\n' },
				{ name: 'CR', eol: '\r' },
			];

			for (let i = 0; i < lineEndings.length; i += 1) {
				const { name, eol } = lineEndings[i];
				const content = ['// ' + name, 'fn a() -> f32 {', '\treturn 1.0;', '}'].join(eol);
				const files = { 'main.wgsl': content };
				const toDisk = materializeFixtures(files);

				const browserCode = linkInMemory(files, 'main.wgsl');
				const nodeCode = advanced.link([toDisk('main.wgsl')]);
				expect(browserCode).toBe(nodeCode);

				const browserWithOrigins = linkInMemoryWithOrigins(files, 'main.wgsl');
				const nodeWithOrigins = linkWithOrigins([toDisk('main.wgsl')]);
				expect(browserWithOrigins.code).toBe(nodeWithOrigins.code);
				expect(browserWithOrigins.origins).toEqual(
					normalizeNodeOrigins(nodeWithOrigins.origins, tempDir),
				);
			}
		});

		test('recursive relative includes with leading whitespace and trailing // comments match Node', () => {
			const files: Record<string, string> = {
				'shared/leaf.wgsl': 'fn leaf() -> f32 { return 0.5; }',
				'sub/mid.wgsl': [
					'  #include "../shared/leaf.wgsl" // bring in leaf',
					'fn mid() -> f32 { return leaf() + 1.0; }',
				].join('\n'),
				'main.wgsl': [
					'   #include "sub/mid.wgsl" // nested relative include',
					'fn main() -> f32 { return mid(); }',
				].join('\n'),
			};
			const toDisk = materializeFixtures(files);

			const browserWithOrigins = linkInMemoryWithOrigins(files, 'main.wgsl');
			const nodeWithOrigins = linkWithOrigins([toDisk('main.wgsl')]);

			expect(browserWithOrigins.code).toBe(advanced.link([toDisk('main.wgsl')]));
			expect(browserWithOrigins.code).toBe(nodeWithOrigins.code);
			expect(browserWithOrigins.origins).toEqual(
				normalizeNodeOrigins(nodeWithOrigins.origins, tempDir),
			);
		});

		test('diamond include graph emits shared file once in first-seen order matching advanced.link', () => {
			const files: Record<string, string> = {
				'common.wgsl': 'fn common() -> f32 { return 2.0; }',
				'a.wgsl': '#include "common.wgsl"\nfn a() -> f32 { return common(); }',
				'b.wgsl': '#include "common.wgsl"\nfn b() -> f32 { return common(); }',
				'main.wgsl': [
					'#include "a.wgsl"',
					'#include "b.wgsl"',
					'fn main() -> f32 { return a() + b(); }',
				].join('\n'),
			};
			const toDisk = materializeFixtures(files);

			const linked = linkInMemory(files, 'main.wgsl');
			expect(linked).toBe(advanced.link([toDisk('main.wgsl')]));
			expect(linked).not.toContain('#include');
			expect(countOccurrences(linked, 'fn common()')).toBe(1);
			expect(linked.indexOf('fn common()')).toBeLessThan(linked.indexOf('fn a()'));
			expect(linked.indexOf('fn a()')).toBeLessThan(linked.indexOf('fn b()'));
			expect(linked.indexOf('fn b()')).toBeLessThan(linked.indexOf('fn main()'));
		});

		test('repeated includes and path canonicalization deduplicate identically to advanced.link', () => {
			const files: Record<string, string> = {
				'common.wgsl': 'fn common() -> f32 { return 3.0; }',
				'main.wgsl': [
					'#include "common.wgsl"',
					'#include "./common.wgsl"',
					'#include "sub/../common.wgsl"',
					'fn main() -> f32 { return common(); }',
				].join('\n'),
			};
			const toDisk = materializeFixtures(files);
			// Ensure `sub/` exists for POSIX path.resolve parity
			fs.mkdirSync(path.join(tempDir, 'sub'), { recursive: true });

			const linked = linkInMemory(files, 'main.wgsl');
			expect(linked).toBe(advanced.link([toDisk('main.wgsl')]));
			expect(countOccurrences(linked, 'fn common()')).toBe(1);

			// Backslash vs forward-slash deduplication in virtual linker
			const slashFiles: Record<string, string> = {
				'common.wgsl': 'fn common() -> f32 { return 3.0; }',
				'nested/main.wgsl': [
					'#include "../common.wgsl"',
					'#include "..\\common.wgsl"',
					'fn main() -> f32 { return common(); }',
				].join('\n'),
			};
			const slashLinked = linkInMemory(slashFiles, 'nested/main.wgsl');
			expect(countOccurrences(slashLinked, 'fn common()')).toBe(1);
			expect(slashLinked).toContain('fn main()');
		});

		test('multi-entry linking preserves argument order and skips entries already included', () => {
			const files: Record<string, string> = {
				'shared.wgsl': 'fn shared() -> f32 { return 1.0; }',
				'a.wgsl': 'fn a() -> f32 { return 2.0; }',
				'b.wgsl': 'fn b() -> f32 { return 3.0; }',
				'root.wgsl': '#include "shared.wgsl"\nfn root() -> f32 { return shared(); }',
			};
			const toDisk = materializeFixtures(files);

			const orderedBrowser = linkInMemoryWithOrigins(files, ['a.wgsl', 'b.wgsl']);
			const orderedNode = linkWithOrigins([toDisk('a.wgsl'), toDisk('b.wgsl')]);
			expect(orderedBrowser.code).toBe(orderedNode.code);
			expect(orderedBrowser.origins).toEqual(
				normalizeNodeOrigins(orderedNode.origins, tempDir),
			);
			expect(orderedBrowser.code.indexOf('fn a()')).toBeLessThan(
				orderedBrowser.code.indexOf('fn b()'),
			);

			const dedupBrowser = linkInMemoryWithOrigins(files, [
				'root.wgsl',
				'shared.wgsl',
			]);
			const dedupNode = linkWithOrigins([toDisk('root.wgsl'), toDisk('shared.wgsl')]);
			expect(dedupBrowser.code).toBe(dedupNode.code);
			expect(dedupBrowser.origins).toEqual(
				normalizeNodeOrigins(dedupNode.origins, tempDir),
			);
			expect(countOccurrences(dedupBrowser.code, 'fn shared()')).toBe(1);
		});

		test('inactive conditional branches skip includes without marking and match Node link and compile', () => {
			const files: Record<string, string> = {
				'common.wgsl': 'fn common() -> f32 { return 1.0; }',
				'branch_a.wgsl': 'fn branch_a() -> f32 { return 10.0; }',
				'branch_b.wgsl': 'fn branch_b() -> f32 { return 20.0; }',
				'main.wgsl': [
					'#if 0',
					'#include "common.wgsl"',
					'#include "does-not-exist.wgsl"',
					'#if 1',
					'#include "branch_a.wgsl"',
					'#endif',
					'#endif',
					'#include "common.wgsl"',
					'#define USE_A',
					'#ifdef USE_A',
					'#include "branch_a.wgsl"',
					'#else',
					'#include "branch_b.wgsl"',
					'#endif',
					'#define FEATURE 1',
					'#ifndef FEATURE',
					'#include "does-not-exist-2.wgsl"',
					'#elif FEATURE',
					'#include "branch_b.wgsl"',
					'#else',
					'#include "does-not-exist-3.wgsl"',
					'#endif',
					'fn main() -> f32 { return common() + branch_a() + branch_b(); }',
				].join('\n'),
			};
			const toDisk = materializeFixtures(files);

			const linked = linkInMemory(files, 'main.wgsl');
			expect(linked).toBe(advanced.link([toDisk('main.wgsl')]));
			expect(countOccurrences(linked, 'fn common()')).toBe(1);
			expect(countOccurrences(linked, 'fn branch_a()')).toBe(1);
			expect(countOccurrences(linked, 'fn branch_b()')).toBe(1);

			const browserCompiled = preprocessWgsl(linked);
			const nodeCompiled = compile({ input: toDisk('main.wgsl') }).code;
			expect(browserCompiled).toBe(nodeCompiled);
		});

		test('cross-file #define/#undef, function-like macros, and #define comments match Node', () => {
			const files: Record<string, string> = {
				'flags.wgsl': [
					'#define NEED_COMMON',
					'#define X 1 // trailing comment',
					'#define Y 1 /* outer /* inner */ */',
					'#define ADD(a, b) ((a) + (b))',
					'#define LEVEL ADD(X, Y)',
				].join('\n'),
				'common.wgsl': 'fn common() -> f32 { return 4.0; }',
				'level2.wgsl': 'fn level2() -> f32 { return 2.0; }',
				'disabled.wgsl': 'fn disabled() -> f32 { return 0.0; }',
				'main.wgsl': [
					'#include "flags.wgsl"',
					'#ifdef NEED_COMMON',
					'#include "common.wgsl"',
					'#endif',
					'#undef NEED_COMMON',
					'#ifdef NEED_COMMON',
					'#include "disabled.wgsl"',
					'#endif',
					'#if LEVEL == 2',
					'#include "level2.wgsl"',
					'#endif',
					'fn main() -> f32 { return common() + level2(); }',
				].join('\n'),
			};
			const toDisk = materializeFixtures(files);

			const linked = linkInMemory(files, 'main.wgsl');
			expect(linked).toBe(advanced.link([toDisk('main.wgsl')]));
			expect(linked).not.toContain('fn disabled()');
			expect(preprocessWgsl(linked)).toBe(compile({ input: toDisk('main.wgsl') }).code);
		});

		test('comment and quoted-string safety ignores commented includes and quoted block-comment openers', () => {
			const files: Record<string, string> = {
				'real.wgsl': 'fn real_fn() -> f32 { return 1.0; }',
				'main.wgsl': [
					'// #include "missing.wgsl"',
					'/* #include "missing.wgsl" */',
					'/* outer /* #include "missing.wgsl" */ still comment',
					'#include "missing.wgsl"',
					'*/',
					'/* start',
					'*/ #include "missing.wgsl"',
					'#if 0',
					'#define TEXT "/*"',
					'#define RAW `/*`',
					'#endif',
					'#include "real.wgsl"',
					'fn main() -> f32 { return real_fn(); }',
				].join('\n'),
			};
			const toDisk = materializeFixtures(files);

			const linked = linkInMemory(files, 'main.wgsl');
			expect(linked).toBe(advanced.link([toDisk('main.wgsl')]));
			expect(linked).toContain('fn real_fn()');
		});

		test('malformed #include passes through linker (matching Node) and is rejected by preprocessWgsl', () => {
			const files: Record<string, string> = {
				'main.wgsl': '#include missing-quotes\nfn main() {}',
			};
			const toDisk = materializeFixtures(files);

			const linked = linkInMemory(files, 'main.wgsl');
			expect(linked).toBe(advanced.link([toDisk('main.wgsl')]));
			expect(linked).toContain('#include missing-quotes');

			expect(() => preprocessWgsl(linked)).toThrow(WgslPlusError);
			expect(() => preprocessWgsl(linked)).toThrow(/Unexpected #include directive|#include/i);
		});

		test('deep double-include chain (depth 21) stays linear and matches Node compile', () => {
			const depth = 21;
			const files: Record<string, string> = {
				[`f${depth}.wgsl`]: 'fn leaf() -> f32 { return 1.0; }',
			};
			for (let i = depth - 1; i >= 0; i -= 1) {
				files[`f${i}.wgsl`] = [
					'#if 1',
					`#include "f${i + 1}.wgsl"`,
					`#include "f${i + 1}.wgsl"`,
					'#endif',
					`fn f${i}() -> f32 { return 1.0; }`,
				].join('\n');
			}
			files['root.wgsl'] = [
				'#include "f0.wgsl"',
				'fn root() -> f32 { return f0() + leaf(); }',
			].join('\n');

			const toDisk = materializeFixtures(files);
			const linked = linkInMemory(files, 'root.wgsl');
			expect(linked.length).toBeLessThan(50000);
			expect(countOccurrences(linked, 'fn leaf()')).toBe(1);
			expect(countOccurrences(linked, 'fn f0()')).toBe(1);
			expect(countOccurrences(linked, 'fn root()')).toBe(1);
			expect(preprocessWgsl(linked)).toBe(compile({ input: toDisk('root.wgsl') }).code);
		});

		test('consecutive calls are stateless even after a mid-walk error', () => {
			const brokenFiles: Record<string, string> = {
				'a.wgsl': '#include "b.wgsl"',
				'b.wgsl': '#include "missing.wgsl"',
			};
			expect(() => linkInMemory(brokenFiles, 'a.wgsl')).toThrow(WgslPlusError);

			const validFiles: Record<string, string> = {
				'common.wgsl': 'fn common() -> f32 { return 1.0; }',
				'main.wgsl': '#include "common.wgsl"\nfn main() -> f32 { return common(); }',
			};
			const first = linkInMemoryWithOrigins(validFiles, 'main.wgsl');
			const second = linkInMemoryWithOrigins(validFiles, 'main.wgsl');
			expect(second).toEqual(first);
		});

		test('linkInMemoryWithOrigins preserves exact per-line origins across nested, duplicate, and inactive includes', () => {
			const files: Record<string, string> = {
				'leaf.wgsl': ['// leaf line 1', 'fn leaf() -> f32 { return 1.0; }'].join('\n'),
				'mid.wgsl': [
					'#include "leaf.wgsl"',
					'// mid line 2',
					'fn mid() -> f32 { return leaf(); }',
				].join('\n'),
				'main.wgsl': [
					'#if 0',
					'#include "leaf.wgsl"',
					'#endif',
					'#include "mid.wgsl"',
					'#include "leaf.wgsl"',
					'fn main() -> f32 { return mid(); }',
				].join('\n'),
			};
			const toDisk = materializeFixtures(files);

			const browserResult = linkInMemoryWithOrigins(files, 'main.wgsl');
			const nodeResult = linkWithOrigins([toDisk('main.wgsl')]);

			expect(browserResult.code).toBe(nodeResult.code);
			expect(browserResult.origins.length).toBe(browserResult.code.split('\n').length);
			expect(browserResult.origins).toEqual(
				normalizeNodeOrigins(nodeResult.origins, tempDir),
			);
		});

		test('end-to-end linkInMemory + preprocessWgsl matches compile({ input }) byte-for-byte', () => {
			const files: Record<string, string> = {
				'math/constants.wgsl': [
					'#define PI 3.14159',
					'#define SCALE(v) ((v) * 2.0)',
				].join('\n'),
				'math/helpers.wgsl': [
					'#include "constants.wgsl"',
					'fn double_pi() -> f32 { return SCALE(PI); }',
				].join('\n'),
				'main.wgsl': [
					'#define MODE 2',
					'#include "math/constants.wgsl"',
					'#include "math/helpers.wgsl"',
					'#if MODE == 1',
					'fn pick() -> f32 { return 1.0; }',
					'#elif MODE == 2',
					'fn pick() -> f32 { return double_pi(); }',
					'#else',
					'fn pick() -> f32 { return 0.0; }',
					'#endif',
					'#undef MODE',
					'#ifndef MODE',
					'fn entry() -> f32 { return pick(); }',
					'#endif',
				].join('\n'),
			};
			const toDisk = materializeFixtures(files);

			const browserCode = preprocessWgsl(linkInMemory(files, 'main.wgsl'));
			const nodeCode = compile({ input: toDisk('main.wgsl') }).code;
			expect(browserCode).toBe(nodeCode);
		});
	});

	describe('Group 2: browser-link.ts parity — error fixtures', () => {
		test('missing top-level entry throws WgslPlusError with File not found and undefined line', () => {
			expectWgslPlusError(() => linkInMemory({}, 'missing.wgsl'), {
				message: /File not found: missing\.wgsl/,
				file: 'missing.wgsl',
				line: undefined,
			});

			const missingDisk = path.join(tempDir, 'missing.wgsl');
			expectWgslPlusError(() => advanced.link([missingDisk]), {
				message: /File not found:/,
				file: missingDisk,
				line: undefined,
			});
		});

		test('missing active #include throws matching WgslPlusError for both LF and CRLF', () => {
			const eols = ['\n', '\r\n'];
			for (let i = 0; i < eols.length; i += 1) {
				const files: Record<string, string> = {
					'main.wgsl': ['// header', '#include "missing.wgsl"', 'fn main() {}'].join(
						eols[i],
					),
				};
				assertLinkerErrorParity(
					files,
					'main.wgsl',
					/Linked file not found: missing\.wgsl in /,
					'main.wgsl',
					2,
				);
			}
		});

		test('direct self-include, 2-file cycle, and 3-file nested cycle report matching basename chains and lines', () => {
			assertLinkerErrorParity(
				{
					'a.wgsl': ['// line 1', '#include "a.wgsl"'].join('\n'),
				},
				'a.wgsl',
				/Circular dependency detected: a\.wgsl -> a\.wgsl/,
				'a.wgsl',
				2,
			);

			assertLinkerErrorParity(
				{
					'a.wgsl': '#include "b.wgsl"\nfn a() {}',
					'b.wgsl': ['// line 1', '// line 2', '#include "a.wgsl"'].join('\n'),
				},
				'a.wgsl',
				/Circular dependency detected: a\.wgsl -> b\.wgsl -> a\.wgsl/,
				'b.wgsl',
				3,
			);

			assertLinkerErrorParity(
				{
					'a.wgsl': '#include "sub/b.wgsl"',
					'sub/b.wgsl': '#include "../deep/c.wgsl"',
					'deep/c.wgsl': ['// line 1', '#include "../a.wgsl"'].join('\n'),
				},
				'a.wgsl',
				/Circular dependency detected: a\.wgsl -> b\.wgsl -> c\.wgsl -> a\.wgsl/,
				'deep/c.wgsl',
				2,
			);
		});

		test('conditional and directive errors match Node advanced.link in message, file, and 1-based line', () => {
			const cases: Array<{
				name: string;
				files: Record<string, string>;
				expectedMessage: RegExp | string;
				expectedFile: string;
				expectedLine: number;
			}> = [
				{
					name: 'unmatched #if in main',
					files: { 'main.wgsl': '// line 1\n#if 1\nfn a() {}' },
					expectedMessage: 'Unmatched #if, #ifdef, or #ifndef',
					expectedFile: 'main.wgsl',
					expectedLine: 2,
				},
				{
					name: 'unmatched #ifdef in included file',
					files: {
						'inc.wgsl': '// line 1\n// line 2\n#ifdef FOO\nfn a() {}',
						'main.wgsl': '#include "inc.wgsl"',
					},
					expectedMessage: 'Unmatched #if, #ifdef, or #ifndef',
					expectedFile: 'inc.wgsl',
					expectedLine: 3,
				},
				{
					name: 'unmatched #ifndef',
					files: { 'main.wgsl': '#ifndef FOO\nfn a() {}' },
					expectedMessage: 'Unmatched #if, #ifdef, or #ifndef',
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: '#elif without matching #if',
					files: { 'main.wgsl': '// line 1\n#elif 1\n#endif' },
					expectedMessage: 'Unexpected #elif without matching #if',
					expectedFile: 'main.wgsl',
					expectedLine: 2,
				},
				{
					name: '#elif after #else',
					files: { 'main.wgsl': '#if 0\n#else\n#elif 1\n#endif' },
					expectedMessage: 'Unexpected #elif after #else',
					expectedFile: 'main.wgsl',
					expectedLine: 3,
				},
				{
					name: '#else without matching #if',
					files: { 'main.wgsl': '// line 1\n#else\n#endif' },
					expectedMessage: 'Unexpected #else without matching #if',
					expectedFile: 'main.wgsl',
					expectedLine: 2,
				},
				{
					name: 'multiple #else directives',
					files: { 'main.wgsl': '#if 1\n#else\n#else\n#endif' },
					expectedMessage: 'Multiple #else directives for the same conditional',
					expectedFile: 'main.wgsl',
					expectedLine: 3,
				},
				{
					name: '#endif without matching #if',
					files: { 'main.wgsl': '// line 1\n// line 2\n#endif' },
					expectedMessage: 'Unexpected #endif without matching #if',
					expectedFile: 'main.wgsl',
					expectedLine: 3,
				},
				{
					name: 'empty #if expression',
					files: { 'main.wgsl': '// line 1\n#if\n#endif' },
					expectedMessage: /#if|expression|empty/i,
					expectedFile: 'main.wgsl',
					expectedLine: 2,
				},
				{
					name: 'unbalanced parentheses in #if',
					files: { 'main.wgsl': '#if (1 + 2\n#endif' },
					expectedMessage: /paren|expression|unexpected/i,
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'string literal in #if',
					files: { 'main.wgsl': '#if "hello"\n#endif' },
					expectedMessage: /unexpected|invalid|token|character|string/i,
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'malformed #elif expression',
					files: { 'main.wgsl': '#if 0\n#elif === 1\n#endif' },
					expectedMessage: /unexpected|invalid|expression|token/i,
					expectedFile: 'main.wgsl',
					expectedLine: 2,
				},
				{
					name: 'missing macro name in #define',
					files: { 'main.wgsl': '#define' },
					expectedMessage: 'Invalid or missing macro name in #define',
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'invalid macro name in #define',
					files: { 'main.wgsl': '// line 1\n#define 123 456' },
					expectedMessage: 'Invalid or missing macro name in #define',
					expectedFile: 'main.wgsl',
					expectedLine: 2,
				},
				{
					name: 'missing macro name in #undef',
					files: { 'main.wgsl': '#undef' },
					expectedMessage: 'Invalid or missing macro name in #undef',
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'invalid macro name in #undef',
					files: { 'main.wgsl': '#undef 123' },
					expectedMessage: 'Invalid or missing macro name in #undef',
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'missing macro name in #ifdef',
					files: { 'main.wgsl': '#ifdef\n#endif' },
					expectedMessage: 'Invalid or missing macro name in #ifdef',
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'invalid macro name in #ifdef',
					files: { 'main.wgsl': '#ifdef 123\n#endif' },
					expectedMessage: 'Invalid or missing macro name in #ifdef',
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'missing macro name in #ifndef',
					files: { 'main.wgsl': '#ifndef\n#endif' },
					expectedMessage: 'Invalid or missing macro name in #ifndef',
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'invalid macro name in #ifndef',
					files: { 'main.wgsl': '#ifndef 123\n#endif' },
					expectedMessage: 'Invalid or missing macro name in #ifndef',
					expectedFile: 'main.wgsl',
					expectedLine: 1,
				},
				{
					name: 'invalid function-like macro invocation during #define expansion',
					files: { 'main.wgsl': '#define ADD(a, b) a + b\n#define BAD ADD(1)' },
					expectedMessage: /ADD|argument|expected/i,
					expectedFile: 'main.wgsl',
					expectedLine: 2,
				},
			];

			for (let i = 0; i < cases.length; i += 1) {
				const testCase = cases[i];
				assertLinkerErrorParity(
					testCase.files,
					'main.wgsl',
					testCase.expectedMessage,
					testCase.expectedFile,
					testCase.expectedLine,
				);
			}
		});
	});

	describe('Group 3: wrap-output.ts parity — generateOutput and compile', () => {
		const trickyPayloads: readonly string[] = [
			'',
			'\\',
			'// C:\\users\\shaders \\n',
			'// backtick ` here',
			'// template ${value} interpolation',
			'// escaped \\${value} interpolation',
			'// C:\\users\\shaders \\n ` ${value} \\${nested}\r\nfn main() {}',
			'fn a() -> f32 {\r\n\treturn 1.0;\r\n}\r\n',
		];

		test('default export matches wrapOutput', () => {
			expect(defaultWrapOutput).toBe(wrapOutput);
		});

		test('generateOutputInBrowser matches Node generateOutput byte-for-byte across extensions, paths, exportTypes, and payloads', () => {
			const targets: Array<{ outputPath: string; exportType?: string }> = [
				{ outputPath: 'out.wgsl' },
				{ outputPath: 'shaders/out.wgsl' },
				{ outputPath: 'shaders/out.wgsl/' },
				{ outputPath: 'out.ts' },
				{ outputPath: 'shaders/out.ts' },
				{ outputPath: 'out.js' },
				{ outputPath: 'out.js', exportType: '' },
				{ outputPath: 'out.js', exportType: 'esm' },
				{ outputPath: 'out.js', exportType: 'commonjs' },
				{ outputPath: 'shaders\\out.js', exportType: 'esm' },
			];

			for (let i = 0; i < targets.length; i += 1) {
				const { outputPath, exportType } = targets[i];
				for (let j = 0; j < trickyPayloads.length; j += 1) {
					const payload = trickyPayloads[j];
					expect(generateOutputInBrowser(outputPath, payload, exportType)).toBe(
						generateOutput(outputPath, payload, exportType),
					);
				}
			}
		});

		test('escapeTemplateLiteral and wrapped JS/TS outputs round-trip back to the exact original string', () => {
			expect(escapeTemplateLiteral('\\${x}')).toBe('\\\\\\${x}');

			const modes: Array<{
				format: BrowserOutputFormat;
				exportType?: BrowserExportType;
				prefix: string;
			}> = [
				{ format: 'js', prefix: 'export default ' },
				{ format: 'js', exportType: 'esm', prefix: 'export default ' },
				{ format: 'js', exportType: 'commonjs', prefix: 'module.exports = ' },
				{ format: 'ts', prefix: 'export default ' },
			];

			for (let i = 0; i < modes.length; i += 1) {
				const mode = modes[i];
				for (let j = 0; j < trickyPayloads.length; j += 1) {
					const payload = trickyPayloads[j];
					const wrapped = wrapOutput(payload, mode.format, mode.exportType);
					expect(wrapped.startsWith(mode.prefix + '`')).toBe(true);
					expect(wrapped.endsWith('`;')).toBe(true);

					const templateLiteralExpr = wrapped.slice(
						mode.prefix.length,
						wrapped.length - 1,
					);
					const evaluated = vm.runInNewContext(`(${templateLiteralExpr})`) as string;
					// ECMAScript template literal TV normalizes raw CRLF/CR to LF.
					const expectedEvaluated = payload
						.replace(/\r\n/g, '\n')
						.replace(/\r/g, '\n');
					expect(evaluated).toBe(expectedEvaluated);
				}
			}
		});

		test('generateOutputInBrowser error messages match Node generateOutput', () => {
			expect(() => generateOutputInBrowser('out.js', 'fn a() {}', 'amd')).toThrow(
				"Invalid export type: amd. Must be 'esm' or 'commonjs'",
			);
			expect(() => generateOutput('out.js', 'fn a() {}', 'amd')).toThrow(
				"Invalid export type: amd. Must be 'esm' or 'commonjs'",
			);

			const invalidPaths: Array<{ outputPath: string; expectedExt: string }> = [
				{ outputPath: 'out.txt', expectedExt: '.txt' },
				{ outputPath: 'out', expectedExt: '' },
				{ outputPath: '.wgsl', expectedExt: '' },
				{ outputPath: 'dir/.wgsl', expectedExt: '' },
				{ outputPath: 'dir/.', expectedExt: '' },
				{ outputPath: 'dir/..', expectedExt: '' },
			];

			for (let i = 0; i < invalidPaths.length; i += 1) {
				const { outputPath, expectedExt } = invalidPaths[i];
				const expectedMessage = `Unsupported output extension: ${expectedExt}. Must be .wgsl, .js, or .ts`;
				expect(() => generateOutputInBrowser(outputPath, 'fn a() {}')).toThrow(
					expectedMessage,
				);
				expect(() => generateOutput(outputPath, 'fn a() {}')).toThrow(
					expectedMessage,
				);
			}
		});

		test('wrapOutput matches compile({ input, format, exportType }).code byte-for-byte', () => {
			const source = [
				'// C:\\path\\shader ` ${expr} \\${nested}',
				'fn main() -> f32 { return 1.0; }',
			].join('\n');
			const toDisk = materializeFixtures({ 'main.wgsl': source });
			const preprocessed = preprocessWgsl(source);

			expect(wrapOutput(preprocessed, 'wgsl')).toBe(
				compile({ input: toDisk('main.wgsl'), format: 'wgsl' }).code,
			);
			expect(wrapOutput(preprocessed, 'js')).toBe(
				compile({ input: toDisk('main.wgsl'), format: 'js' }).code,
			);
			expect(wrapOutput(preprocessed, 'js', 'esm')).toBe(
				compile({ input: toDisk('main.wgsl'), format: 'js', exportType: 'esm' }).code,
			);
			expect(wrapOutput(preprocessed, 'js', 'commonjs')).toBe(
				compile({
					input: toDisk('main.wgsl'),
					format: 'js',
					exportType: 'commonjs',
				}).code,
			);
			expect(wrapOutput(preprocessed, 'ts')).toBe(
				compile({ input: toDisk('main.wgsl'), format: 'ts' }).code,
			);
		});

		test('wrapOutput validation errors match compile() rules', () => {
			const toDisk = materializeFixtures({ 'main.wgsl': 'fn main() {}' });
			const nonJsMsg = 'Export type should not be specified for non-js outputs';

			expect(() => wrapOutput('fn main() {}', 'wgsl', 'esm')).toThrow(nonJsMsg);
			expect(() => wrapOutput('fn main() {}', 'wgsl', 'commonjs')).toThrow(nonJsMsg);
			expect(() => wrapOutput('fn main() {}', 'ts', 'esm')).toThrow(nonJsMsg);
			expect(() => wrapOutput('fn main() {}', 'ts', 'commonjs')).toThrow(nonJsMsg);
			expect(() =>
				compile({ input: toDisk('main.wgsl'), format: 'wgsl', exportType: 'esm' }),
			).toThrow(nonJsMsg);
			expect(() =>
				compile({ input: toDisk('main.wgsl'), format: 'ts', exportType: 'esm' }),
			).toThrow(nonJsMsg);

			const badExportMsg = "Invalid export type: amd. Must be 'esm' or 'commonjs'";
			expect(() =>
				wrapOutput('fn main() {}', 'js', 'amd' as BrowserExportType),
			).toThrow(badExportMsg);
			expect(() =>
				compile({
					input: toDisk('main.wgsl'),
					format: 'js',
					exportType: 'amd' as BrowserExportType,
				}),
			).toThrow(badExportMsg);

			expect(() =>
				wrapOutput('fn main() {}', 'txt' as BrowserOutputFormat),
			).toThrow("Unsupported output format: txt. Must be 'wgsl', 'js', or 'ts'");
		});
	});

	describe('Group 4: homepage demo parity and static contract verification', () => {
		describe('4A: home-demo.ts pipeline parity and state invariants', () => {
			test('exports expected constants and allocates fresh fixture objects per call', () => {
				expect(HOME_DEMO_FILES).toEqual([
					'main.wgsl',
					'common/lighting.wgsl',
					'common/shadows.wgsl',
				]);
				expect(DEFAULT_HOME_DEMO_STATE).toEqual({
					enableShadows: true,
					activeFile: 'main.wgsl',
					outputFormat: 'wgsl',
				});

				const firstOn = createHomeDemoFixtures(true);
				const secondOn = createHomeDemoFixtures(true);
				expect(firstOn).not.toBe(secondOn);
				firstOn['main.wgsl'] = 'mutated';
				expect(createHomeDemoFixtures(true)['main.wgsl']).not.toBe('mutated');

				const firstOff = createHomeDemoFixtures(false);
				const secondOff = createHomeDemoFixtures(false);
				expect(firstOff).not.toBe(secondOff);
				firstOff['common/lighting.wgsl'] = 'mutated';
				expect(createHomeDemoFixtures(false)['common/lighting.wgsl']).not.toBe(
					'mutated',
				);
			});

			test('runHomeDemo matches Node compile() byte-for-byte across all 6 flag/format combinations', () => {
				const shadowModes: readonly boolean[] = [true, false];
				const formats: readonly BrowserOutputFormat[] = ['wgsl', 'js', 'ts'];

				for (let i = 0; i < shadowModes.length; i += 1) {
					const enableShadows = shadowModes[i];
					for (let j = 0; j < formats.length; j += 1) {
						const outputFormat = formats[j];
						const result = runHomeDemo(
							{ enableShadows, outputFormat },
							preprocessWgsl,
						);
						const toDisk = materializeFixtures(result.fixtures);
						const compiled = compile({
							input: toDisk('main.wgsl'),
							format: outputFormat,
							...(outputFormat === 'js' ? { exportType: 'esm' as const } : {}),
						});

						expect(result.wrapped).toBe(compiled.code);
						expect(countOccurrences(result.preprocessed, 'fn lambert(')).toBe(1);
						expect(countOccurrences(result.preprocessed, 'struct Light')).toBe(1);
						expect(result.preprocessed).not.toMatch(
							/^\s*#(?:include|define|ifdef|else|endif)\b/m,
						);

						if (enableShadows) {
							expect(result.includedCount).toBe(3);
							expect(result.preprocessed).toContain('fn sample_shadow(');
							expect(result.preprocessed).toContain(
								'sample_shadow(world_pos, 4u)',
							);
						} else {
							expect(result.includedCount).toBe(2);
							expect(result.preprocessed).not.toContain('sample_shadow');
							expect(result.preprocessed).toContain('let shadow = 1.0;');
						}
					}
				}
			});

			test('runHomeDemo respects activeFile selection and runs linkInMemory strictly before preprocessFn', () => {
				const spyCalls: string[] = [];
				const spyPreprocess = (code: string): string => {
					spyCalls.push(code);
					return preprocessWgsl(code);
				};

				const defaultResult = runHomeDemo(
					{ enableShadows: true, outputFormat: 'wgsl' },
					spyPreprocess,
				);
				expect(defaultResult.activeFileSource).toBe(
					defaultResult.fixtures['main.wgsl'],
				);
				expect(spyCalls).toHaveLength(1);
				expect(spyCalls[0]).toBe(defaultResult.linked);
				expect(spyCalls[0]).not.toContain('#include');

				const filesToSelect: readonly HomeDemoFile[] = [
					'common/lighting.wgsl',
					'common/shadows.wgsl',
				];
				for (let i = 0; i < filesToSelect.length; i += 1) {
					const activeFile = filesToSelect[i];
					const result = runHomeDemo(
						{ enableShadows: true, outputFormat: 'ts', activeFile },
						preprocessWgsl,
					);
					expect(result.activeFileSource).toBe(result.fixtures[activeFile]);
				}
			});
		});

		describe('4B: static contract inspection of site/index.html', () => {
			let html = '';

			beforeAll(() => {
				html = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
			});

			test('declares brand-first hero, CTAs, and install copy button with polite live status', () => {
				expect(html).toContain('<h1 id="home-title" class="hero-wordmark">WGSL+</h1>');
				expect(html).toContain('class="hero-headline"');
				expect(html).toContain('class="hero-supporting"');
				expect(html).toContain(
					'<a class="btn btn-primary" href="#quick-start">Get started</a>',
				);
				expect(html).toMatch(
					/<a[\s\S]*?href="https:\/\/github\.com\/JSideris\/wgsl-plus"[\s\S]*?target="_blank"[\s\S]*?rel="noopener noreferrer"[\s\S]*?>View on GitHub<\/a\s*>/,
				);
				expect(html).toMatch(
					/<button[\s\S]*?type="button"[\s\S]*?id="hero-install-copy"[\s\S]*?data-copy-text="npm install wgsl-plus"[\s\S]*?>[\s\S]*?<code>npm install wgsl-plus<\/code>[\s\S]*?<\/button>/,
				);
				expect(html).toContain('id="hero-copy-status" aria-live="polite"');
			});

			test('declares live demo bench controls, tablists, and static fallback WGSL panels', () => {
				expect(html).toContain('id="hero-demo"');
				expect(html).toMatch(
					/<button[\s\S]*?type="button"[\s\S]*?id="demo-flag-toggle"[\s\S]*?aria-pressed="true"[\s\S]*?#define ENABLE_SHADOWS[\s\S]*?<\/button>/,
				);

				expect(html).toContain('role="tablist"');
				expect(html).toContain('data-tablist="output-format"');
				const outputFormats = ['wgsl', 'js', 'ts'];
				for (let i = 0; i < outputFormats.length; i += 1) {
					const fmt = outputFormats[i];
					expect(html).toMatch(
						new RegExp(
							`<button[\\s\\S]*?type="button"[\\s\\S]*?role="tab"[\\s\\S]*?data-format="${fmt}"[\\s\\S]*?aria-controls="demo-output-panel"`,
						),
					);
				}

				expect(html).toContain('data-tablist="source-files"');
				const sourceFiles = [
					'main.wgsl',
					'common/lighting.wgsl',
					'common/shadows.wgsl',
				];
				for (let i = 0; i < sourceFiles.length; i += 1) {
					const file = sourceFiles[i].replace(/\./g, '\\.').replace(/\//g, '\\/');
					expect(html).toMatch(
						new RegExp(
							`<button[\\s\\S]*?type="button"[\\s\\S]*?role="tab"[\\s\\S]*?data-file="${file}"[\\s\\S]*?aria-controls="demo-input-panel"`,
						),
					);
				}

				expect(html).toContain('id="demo-input-panel"');
				expect(html).toContain('id="demo-input-code"');
				expect(html).toContain('id="demo-output-panel"');
				expect(html).toContain('id="demo-output-code"');
				expect(html).toContain('#define ENABLE_SHADOWS');
				expect(html).toContain('fn lambert');
				expect(html).toContain('fn sample_shadow');
				expect(html).toContain('fn fs_main');
			});

			test('declares quick-start CLI and programmatic API snippets, copy buttons, and relative next-step links', () => {
				expect(html).toContain('id="quick-start"');
				expect(html).toContain('npm install -g wgsl-plus');
				expect(html).toContain('npx wgsl-plus input.wgsl -o output.wgsl');
				expect(html).toContain("import { compile } from 'wgsl-plus';");
				expect(html).toContain('compile({');
				expect(html).toContain('data-copy-target="quick-start-cli-code"');
				expect(html).toContain('data-copy-target="quick-start-api-code"');
				expect(html).toContain('href="documentation.html#installation"');
				expect(html).toContain('href="documentation.html#cli-and-api"');
				expect(html).toContain('href="showcase.html"');
			});

			test('declares semantic 6-item feature grid linking to all 6 documentation anchors', () => {
				expect(html).toContain('id="features"');
				expect(html).toContain('<ul class="feature-grid">');
				const items = html.match(/<li class="feature-item">/g) ?? [];
				expect(items).toHaveLength(6);

				const expectedAnchors = [
					'documentation.html#include-linker',
					'documentation.html#preprocessor-directives',
					'documentation.html#multi-format-output',
					'documentation.html#transforms',
					'documentation.html#error-line-mapping',
					'documentation.html#cli-and-api',
				];
				for (let i = 0; i < expectedAnchors.length; i += 1) {
					expect(html).toContain(`href="${expectedAnchors[i]}"`);
				}
			});

			test('preserves chrome, loads ./home.css and ./home.ts, and uses relative internal URLs only', () => {
				expect(html).toContain('href="./styles/site-base.css"');
				expect(html).toContain('href="./home.css"');
				expect(html).toContain('<script type="module" src="./home.ts"></script>');
				expect(html).not.toContain('./scripts/chrome-entry.ts');
				expect(html).toContain('<body data-page="home">');
				expect(html).toContain('<a class="skip-link" href="#main-content">');

				const currentMatches = html.match(/aria-current="page"/g) ?? [];
				expect(currentMatches).toHaveLength(1);
				expect(html).toMatch(/<a[^>]*href="index\.html"[^>]*aria-current="page"/);

				const urls = extractUrls(html);
				expect(urls.length).toBeGreaterThan(0);
				for (let i = 0; i < urls.length; i += 1) {
					const url = urls[i];
					if (
						url.startsWith('https://') ||
						url.startsWith('http://') ||
						url.startsWith('mailto:') ||
						url.startsWith('#')
					) {
						continue;
					}
					expect({ url, startsWithSlash: url.startsWith('/') }).toEqual({
						url,
						startsWithSlash: false,
					});
				}
			});
		});

		describe('4C: static contract inspection of site/home.css', () => {
			let css = '';

			beforeAll(() => {
				css = fs.readFileSync(path.join(SITE_DIR, 'home.css'), 'utf8');
			});

			test('defines output reveal animation, reduced-motion suppression, breakpoints, focus styles, and syntax tokens', () => {
				expect(css).toContain('@keyframes demo-output-reveal');
				expect(css).toContain('.demo-output-code.is-updating');

				expect(css).toContain('@media (prefers-reduced-motion: reduce)');
				const reducedMotionSection = css.slice(
					css.indexOf('@media (prefers-reduced-motion: reduce)'),
				);
				expect(reducedMotionSection).toContain('animation: none');
				expect(reducedMotionSection).toContain('transition: none');

				expect(css).toContain('@media (max-width: 768px)');
				const mobileSection = css.slice(css.indexOf('@media (max-width: 768px)'));
				expect(mobileSection).toContain('min-height: 44px');
				expect(css).toContain('@media (min-width: 769px) and (max-width: 1199px)');
				expect(css).toContain('@media (min-width: 1200px)');

				expect(css).toContain(':focus-visible');

				const tokenClasses = [
					'.tok-comment',
					'.tok-directive',
					'.tok-attr',
					'.tok-keyword',
					'.tok-type',
					'.tok-string',
					'.tok-number',
					'.tok-flag',
				];
				for (let i = 0; i < tokenClasses.length; i += 1) {
					expect(css).toContain(tokenClasses[i]);
				}
			});
		});

		describe('4D: browser import boundaries, ES6 compatibility, and home.ts contract', () => {
			const browserModuleFiles = [
				'utils/browser-link.ts',
				'utils/wrap-output.ts',
				'home-demo.ts',
				'home.ts',
			];

			const jestPureModules = [
				'utils/browser-link.ts',
				'utils/wrap-output.ts',
				'home-demo.ts',
			];

			test('all four browser modules contain zero Node built-ins and zero Node-only src/ imports', () => {
				const forbiddenPatterns: readonly RegExp[] = [
					/from\s+['"](?:node:)?(?:fs|path|os|child_process|crypto|http|https|url|vm)['"]/,
					/from\s+['"]node:/,
					/require\(\s*['"](?:node:)?(?:fs|path|os|child_process|crypto|http|https|url|vm)['"]\s*\)/,
					/from\s+['"][^'"]*src\/(?:index|advanced|compile|tools\/link|tools\/generate-output)(?:\.[jt]s)?['"]/,
				];

				for (let i = 0; i < browserModuleFiles.length; i += 1) {
					const relPath = browserModuleFiles[i];
					const source = fs.readFileSync(path.join(SITE_DIR, relPath), 'utf8');
					for (let j = 0; j < forbiddenPatterns.length; j += 1) {
						expect({
							file: relPath,
							matchesForbidden: forbiddenPatterns[j].test(source),
						}).toEqual({
							file: relPath,
							matchesForbidden: false,
						});
					}
				}
			});

			test('Jest-imported pure modules avoid Vite syntax/aliases and ES2017+/ES2021+ library methods', () => {
				const forbiddenTokens: readonly string[] = [
					'import.meta.glob',
					'?raw',
					"'wgsl-plus-preprocess'",
					'"wgsl-plus-preprocess"',
					'Object.entries(',
					'Object.values(',
					'.replaceAll(',
					'.at(',
					'Object.hasOwn(',
				];

				for (let i = 0; i < jestPureModules.length; i += 1) {
					const relPath = jestPureModules[i];
					const source = fs.readFileSync(path.join(SITE_DIR, relPath), 'utf8');
					for (let j = 0; j < forbiddenTokens.length; j += 1) {
						expect({
							file: relPath,
							token: forbiddenTokens[j],
							present: source.includes(forbiddenTokens[j]),
						}).toEqual({
							file: relPath,
							token: forbiddenTokens[j],
							present: false,
						});
					}
				}
			});

			test('site/home.ts wires wgsl-plus-preprocess, mountChrome, runHomeDemo, highlighting, keyboard tabs, and clipboard', () => {
				const homeTs = fs.readFileSync(path.join(SITE_DIR, 'home.ts'), 'utf8');

				expect(homeTs).toMatch(
					/import\s+preprocessWgsl\s+from\s+['"]wgsl-plus-preprocess['"]/,
				);
				expect(homeTs).toContain("mountChrome('home', document)");
				expect(homeTs).toContain('runHomeDemo(state, preprocessWgsl)');
				expect(homeTs).toContain('highlightCode');
				expect(homeTs).toContain('escapeHtml');
				expect(homeTs).toContain('ArrowLeft');
				expect(homeTs).toContain('ArrowRight');
				expect(homeTs).toContain('Home');
				expect(homeTs).toContain('End');
				expect(homeTs).toContain('navigator.clipboard');
				expect(homeTs).not.toContain('import.meta.glob');
				expect(homeTs).not.toContain('?raw');
			});
		});
	});
});
