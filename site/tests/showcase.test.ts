import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { advanced, compile, WgslPlusError } from '../../src/index';
import preprocessWgsl from '../../src/tools/preprocessing/preprocess-wgsl';
import { BRAND, FOOTER_META, NAV_LINKS } from '../components/chrome';
import {
	createShowcaseRegistry,
	findExampleByKey,
	normalizeFixtureGlobMap,
} from '../examples/registry';
import {
	buildShowCodeSnippet,
	countLines,
	getDefaultControlValues,
	renderShowcaseSidebar,
	resolveExamplePlan,
	resolveShowcaseRoute,
	runShowcaseExample,
	stripShaderConfigDirectives,
	utf8ByteLength,
} from '../examples/runner';
import type {
	ShowcaseCategoryId,
	ShowcaseControlValues,
	ShowcaseExample,
	ShowcaseRegistry,
	ShowcaseTransform,
} from '../examples/types';

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SITE_DIR = path.join(REPO_ROOT, 'site');
const FIXTURES_ROOT = path.join(SITE_DIR, 'examples', 'fixtures');

function loadDiskFixtureGlobMap(fixturesRoot: string): Record<string, string> {
	const result: Record<string, string> = {};

	const walk = (currentDir: string): void => {
		const entries = fs.readdirSync(currentDir, { withFileTypes: true });
		for (let i = 0; i < entries.length; i += 1) {
			const entry = entries[i];
			const fullPath = path.join(currentDir, entry.name);
			if (entry.isDirectory()) {
				walk(fullPath);
			} else if (entry.isFile() && entry.name.endsWith('.wgsl')) {
				const relPosix = path
					.relative(fixturesRoot, fullPath)
					.replace(/\\/g, '/');
				result[`./examples/fixtures/${relPosix}`] = fs.readFileSync(
					fullPath,
					'utf8',
				);
			}
		}
	};

	walk(fixturesRoot);
	return result;
}

function materializeFixtures(
	tempDir: string,
	files: Readonly<Record<string, string>>,
): (virtualPath: string) => string {
	const toDisk = (virtualPath: string): string => {
		const segments = virtualPath
			.replace(/\\/g, '/')
			.split('/')
			.filter((segment) => segment.length > 0);
		return path.join(tempDir, ...segments);
	};

	const keys = Object.keys(files);
	for (let i = 0; i < keys.length; i += 1) {
		const relPath = keys[i];
		const target = toDisk(relPath);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, files[relPath], 'utf8');
	}

	return toDisk;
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

function normalizeDiskPaths(message: string, tempDir: string): string {
	const nativePrefix = tempDir.endsWith(path.sep)
		? tempDir
		: `${tempDir}${path.sep}`;
	const posixRoot = tempDir.replace(/\\/g, '/');
	const posixPrefix = posixRoot.endsWith('/') ? posixRoot : `${posixRoot}/`;

	let normalized = message.split(nativePrefix).join('');
	normalized = normalized.split(posixPrefix).join('');
	normalized = normalized.split(tempDir).join('');
	normalized = normalized.split(posixRoot).join('');
	return normalized.replace(/\\/g, '/');
}

function stripLocationPrefix(message: string): string {
	const colonSpace = message.indexOf(': ');
	return colonSpace === -1 ? message : message.slice(colonSpace + 2);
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

function requireExample(
	registry: ShowcaseRegistry,
	key: string,
): ShowcaseExample {
	const example = findExampleByKey(registry, key);
	expect(example).toBeDefined();
	return example as ShowcaseExample;
}

describe('Phase 5 showcase parity, routing, and static contracts', () => {
	let rawDiskGlobMap: Record<string, string> = {};
	let normalizedFixtures: Record<string, string> = {};
	let registry: ShowcaseRegistry;

	beforeAll(() => {
		rawDiskGlobMap = loadDiskFixtureGlobMap(FIXTURES_ROOT);
		normalizedFixtures = normalizeFixtureGlobMap(rawDiskGlobMap);
		registry = createShowcaseRegistry(normalizedFixtures);
	});

	describe('Group 1: registry, fixture inventory, normalization, hash routing, and sidebar rendering', () => {
		test('assembles 4 canonical categories and 12 unique examples in exact order', () => {
			const expectedCategories: ReadonlyArray<{
				id: ShowcaseCategoryId;
				title: string;
				keys: readonly string[];
			}> = [
				{
					id: 'composition',
					title: 'Modular Composition',
					keys: ['diamond-include-once', 'nested-includes', 'multi-entry-link'],
				},
				{
					id: 'conditional',
					title: 'Conditional Feature Flags',
					keys: [
						'shadow-quality',
						'platform-mobile-desktop',
						'shader-variants',
					],
				},
				{
					id: 'output',
					title: 'Multi-Target Bundling',
					keys: ['multi-format-output', 'transforms'],
				},
				{
					id: 'diagnostics',
					title: 'Diagnostics',
					keys: [
						'missing-include',
						'circular-include',
						'malformed-if',
						'unexpected-include-after-link',
					],
				},
			];

			expect(registry.categories).toHaveLength(4);
			expect(registry.examples).toHaveLength(12);

			const uniqueKeys = new Set<string>();
			for (let i = 0; i < expectedCategories.length; i += 1) {
				const expected = expectedCategories[i];
				const actual = registry.categories[i];
				expect(actual.id).toBe(expected.id);
				expect(actual.title).toBe(expected.title);
				expect(actual.examples.map((ex) => ex.key)).toEqual(expected.keys);

				for (let j = 0; j < actual.examples.length; j += 1) {
					const ex = actual.examples[j];
					expect(ex.category).toBe(expected.id);
					uniqueKeys.add(ex.key);
					expect(findExampleByKey(registry, ex.key)).toBe(ex);
				}
			}

			expect(uniqueKeys.size).toBe(12);
			expect(findExampleByKey(registry, 'does-not-exist')).toBeUndefined();
			expect(
				findExampleByKey(registry, 'DIAMOND-INCLUDE-ONCE'),
			).toBeUndefined();
		});

		test('loads all 24 disk fixtures with zero orphans and validates normalizeFixtureGlobMap', () => {
			const expectedFixturePaths = [
				'diamond-include-once/main.wgsl',
				'diamond-include-once/a.wgsl',
				'diamond-include-once/b.wgsl',
				'diamond-include-once/common.wgsl',
				'nested-includes/root.wgsl',
				'nested-includes/sub/mid.wgsl',
				'nested-includes/shared/leaf.wgsl',
				'multi-entry-link/shared.wgsl',
				'multi-entry-link/vertex.wgsl',
				'multi-entry-link/fragment.wgsl',
				'shadow-quality/main.wgsl',
				'platform-mobile-desktop/main.wgsl',
				'shader-variants/main.wgsl',
				'multi-format-output/main.wgsl',
				'multi-format-output/palette.wgsl',
				'transforms/main.wgsl',
				'missing-include/main.wgsl',
				'circular-include/a.wgsl',
				'circular-include/b.wgsl',
				'malformed-if/empty.wgsl',
				'malformed-if/unbalanced.wgsl',
				'malformed-if/string-literal.wgsl',
				'unexpected-include-after-link/malformed.wgsl',
				'unexpected-include-after-link/unlinked.wgsl',
			].sort();

			const diskFixturePaths = Object.keys(normalizedFixtures).sort();
			expect(diskFixturePaths).toHaveLength(24);
			expect(diskFixturePaths).toEqual(expectedFixturePaths);

			const referencedPaths: string[] = [];
			for (let i = 0; i < registry.examples.length; i += 1) {
				const ex = registry.examples[i];
				const relKeys = Object.keys(ex.fixtures);
				expect(relKeys.length).toBeGreaterThan(0);
				for (let j = 0; j < relKeys.length; j += 1) {
					referencedPaths.push(`${ex.key}/${relKeys[j]}`);
				}
			}
			expect(referencedPaths.sort()).toEqual(diskFixturePaths);

			const syntheticNormalized = normalizeFixtureGlobMap({
				'./examples/fixtures/a/main.wgsl': 'a',
				'site/examples/fixtures/b/sub/file.wgsl': 'b',
				'/examples/fixtures/c/main.wgsl': 'c',
				'.\\examples\\fixtures\\d\\nested\\leaf.wgsl': 'd',
				'///e/main.wgsl': 'e',
			});
			expect(syntheticNormalized).toEqual({
				'a/main.wgsl': 'a',
				'b/sub/file.wgsl': 'b',
				'c/main.wgsl': 'c',
				'd/nested/leaf.wgsl': 'd',
				'e/main.wgsl': 'e',
			});

			expect(() => createShowcaseRegistry({})).toThrow(
				/Missing showcase fixture/,
			);
		});

		test('all example descriptions use relative documentation.html links and never reference website-spec.md', () => {
			const mdLinkRegex = /\[[^\]]+\]\(([^)]+)\)/g;

			for (let i = 0; i < registry.examples.length; i += 1) {
				const example = registry.examples[i];
				expect(example.description).not.toMatch(/website-spec\.md/i);

				const links: string[] = [];
				let match: RegExpExecArray | null;
				mdLinkRegex.lastIndex = 0;
				while ((match = mdLinkRegex.exec(example.description)) !== null) {
					links.push(match[1]);
				}

				expect(links.length).toBeGreaterThan(0);
				for (let j = 0; j < links.length; j += 1) {
					const href = links[j];
					expect(href.startsWith('/')).toBe(false);
					expect(href).toMatch(/^documentation\.html#[a-z0-9-]+$/);
				}
			}
		});

		test('resolveShowcaseRoute resolves default, exact, and case-insensitive hashes and rejects unsafe/unknown hashes', () => {
			const firstExample = registry.examples[0];
			expect(firstExample.key).toBe('diamond-include-once');

			const defaultHashes = ['', '#', '   ', '#main-content', 'main-content'];
			for (let i = 0; i < defaultHashes.length; i += 1) {
				expect(resolveShowcaseRoute(defaultHashes[i], registry)).toEqual({
					kind: 'example',
					example: firstExample,
				});
			}

			expect(resolveShowcaseRoute('#diamond-include-once', registry)).toEqual({
				kind: 'example',
				example: requireExample(registry, 'diamond-include-once'),
			});
			expect(resolveShowcaseRoute('transforms', registry)).toEqual({
				kind: 'example',
				example: requireExample(registry, 'transforms'),
			});
			expect(
				resolveShowcaseRoute('#unexpected-include-after-link', registry),
			).toEqual({
				kind: 'example',
				example: requireExample(registry, 'unexpected-include-after-link'),
			});

			expect(resolveShowcaseRoute('#SHADOW-QUALITY', registry)).toEqual({
				kind: 'example',
				example: requireExample(registry, 'shadow-quality'),
			});
			expect(resolveShowcaseRoute('#Diamond-Include-Once', registry)).toEqual({
				kind: 'example',
				example: requireExample(registry, 'diamond-include-once'),
			});
			expect(resolveShowcaseRoute('#Circular-Include', registry)).toEqual({
				kind: 'example',
				example: requireExample(registry, 'circular-include'),
			});

			const invalidHashes = [
				'#does-not-exist',
				'#/diamond-include-once',
				'/transforms',
				'#../secret',
				'#foo/../diamond-include-once',
				'#%2e%2e%2fsecret',
				'#composition/diamond-include-once',
				'#a\\b',
			];
			for (let i = 0; i < invalidHashes.length; i += 1) {
				const route = resolveShowcaseRoute(invalidHashes[i], registry);
				expect(route.kind).toBe('unknown');
			}

			const emptyRegistry: ShowcaseRegistry = { categories: [], examples: [] };
			expect(resolveShowcaseRoute('', emptyRegistry)).toEqual({
				kind: 'unknown',
				rawKey: '',
			});
		});

		test('renderShowcaseSidebar emits 4 groups, 12 relative #key links, active aria-current, and HTML escaping', () => {
			const inactiveHtml = renderShowcaseSidebar(registry);
			expect(
				countOccurrences(inactiveHtml, 'class="showcase-sidebar-group"'),
			).toBe(4);
			expect(
				countOccurrences(inactiveHtml, 'class="showcase-sidebar-heading"'),
			).toBe(4);
			expect(
				countOccurrences(inactiveHtml, 'class="showcase-sidebar-list"'),
			).toBe(4);
			expect(countOccurrences(inactiveHtml, 'aria-current="page"')).toBe(0);

			const urls = extractUrls(inactiveHtml);
			expect(urls).toHaveLength(12);
			for (let i = 0; i < urls.length; i += 1) {
				expect(urls[i].startsWith('/')).toBe(false);
				expect(urls[i]).toBe(`#${registry.examples[i].key}`);
			}

			const activeHtml = renderShowcaseSidebar(registry, 'transforms');
			expect(countOccurrences(activeHtml, 'aria-current="page"')).toBe(1);
			expect(activeHtml).toContain(
				'class="showcase-sidebar-link is-active" href="#transforms" aria-current="page"',
			);

			const xssRegistry: ShowcaseRegistry = {
				categories: [
					{
						id: 'composition',
						title: 'Cat <script>alert(1)</script> & "quotes"',
						examples: [
							{
								key: 'bad"key><img',
								category: 'composition',
								name: '<b>Bold</b> & "Test"',
								description: 'desc',
								fixtures: { 'main.wgsl': '' },
								entry: 'main.wgsl',
								mode: 'preprocess',
							},
						],
					},
				],
				examples: [],
			};
			const escapedHtml = renderShowcaseSidebar(xssRegistry);
			expect(escapedHtml).not.toContain('<script>');
			expect(escapedHtml).not.toContain('<b>Bold</b>');
			expect(escapedHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
			expect(escapedHtml).toContain('&amp; &quot;quotes&quot;');
			expect(escapedHtml).toContain('&lt;b&gt;Bold&lt;/b&gt;');
			expect(escapedHtml).toContain('href="#bad&quot;key&gt;&lt;img"');
		});
	});

	describe('Group 2: live library parity for all 12 examples and every control state', () => {
		let tempDir = '';

		beforeEach(() => {
			tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-showcase-'));
		});

		afterEach(() => {
			if (tempDir) {
				fs.rmSync(tempDir, { recursive: true, force: true });
				tempDir = '';
			}
		});

		test('Example 1 (diamond-include-once): default and inactiveFirst match Node compile and advanced.link', () => {
			const example = requireExample(registry, 'diamond-include-once');

			const states: readonly ShowcaseControlValues[] = [
				{ inactiveFirst: false },
				{ inactiveFirst: true },
			];

			for (let i = 0; i < states.length; i += 1) {
				const values = states[i];
				const runDir = path.join(tempDir, `case-${i}`);
				const result = runShowcaseExample(example, values, preprocessWgsl);

				expect(result.ok).toBe(true);
				expect(result.outputLanguage).toBe('wgsl');
				expect(result.output).not.toContain('#include');
				expect(countOccurrences(result.output, 'fn common()')).toBe(1);

				const idxCommon = result.output.indexOf('fn common()');
				const idxA = result.output.indexOf('fn a()');
				const idxB = result.output.indexOf('fn b()');
				const idxMain = result.output.indexOf('fn main()');
				expect(idxCommon).toBeGreaterThanOrEqual(0);
				expect(idxCommon).toBeLessThan(idxA);
				expect(idxA).toBeLessThan(idxB);
				expect(idxB).toBeLessThan(idxMain);

				if (values.inactiveFirst === true) {
					expect(
						result.plan.fixtures['main.wgsl'].startsWith(
							'#if 0\n#include "common.wgsl"\n#endif\n',
						),
					).toBe(true);
				}

				const toDisk = materializeFixtures(runDir, result.plan.fixtures);
				const nodeCompiled = compile({ input: toDisk('main.wgsl') }).code;
				const nodeLinkedPreprocessed = advanced.preprocess(
					advanced.link([toDisk('main.wgsl')]),
				);

				expect(result.output).toBe(nodeCompiled);
				expect(result.output).toBe(nodeLinkedPreprocessed);
			}
		});

		test('Example 2 (nested-includes): indented includes and ../ traversal match Node compile and advanced.link', () => {
			const example = requireExample(registry, 'nested-includes');
			const result = runShowcaseExample(example, undefined, preprocessWgsl);

			expect(result.ok).toBe(true);
			expect(result.outputLanguage).toBe('wgsl');
			expect(result.output).not.toContain('#include');
			expect(result.output).not.toContain('#define');
			expect(result.output).toContain('0.25');

			const idxLeaf = result.output.indexOf('fn leaf(');
			const idxMid = result.output.indexOf('fn mid(');
			const idxRoot = result.output.indexOf('fn root(');
			expect(idxLeaf).toBeGreaterThanOrEqual(0);
			expect(idxLeaf).toBeLessThan(idxMid);
			expect(idxMid).toBeLessThan(idxRoot);

			const toDisk = materializeFixtures(tempDir, result.plan.fixtures);
			expect(result.output).toBe(compile({ input: toDisk('root.wgsl') }).code);
			expect(result.output).toBe(
				advanced.preprocess(advanced.link([toDisk('root.wgsl')])),
			);
		});

		test('Example 3 (multi-entry-link): vertex-first and fragment-first preserve order and deduplicate shared.wgsl', () => {
			const example = requireExample(registry, 'multi-entry-link');
			const cases: ReadonlyArray<{
				entryOrder: string;
				expectedEntry: string[];
			}> = [
				{
					entryOrder: 'vertex-first',
					expectedEntry: ['vertex.wgsl', 'fragment.wgsl'],
				},
				{
					entryOrder: 'fragment-first',
					expectedEntry: ['fragment.wgsl', 'vertex.wgsl'],
				},
			];

			for (let i = 0; i < cases.length; i += 1) {
				const testCase = cases[i];
				const runDir = path.join(tempDir, `order-${i}`);
				const result = runShowcaseExample(
					example,
					{ entryOrder: testCase.entryOrder },
					preprocessWgsl,
				);

				expect(result.ok).toBe(true);
				expect(result.plan.entry).toEqual(testCase.expectedEntry);
				expect(result.output).not.toContain('#include');
				expect(countOccurrences(result.output, 'struct FrameData')).toBe(1);

				const idxVs = result.output.indexOf('fn vs_main');
				const idxFs = result.output.indexOf('fn fs_main');
				expect(idxVs).toBeGreaterThanOrEqual(0);
				expect(idxFs).toBeGreaterThanOrEqual(0);
				if (testCase.entryOrder === 'vertex-first') {
					expect(idxVs).toBeLessThan(idxFs);
				} else {
					expect(idxFs).toBeLessThan(idxVs);
				}

				const toDisk = materializeFixtures(runDir, result.plan.fixtures);
				const diskEntries = testCase.expectedEntry.map((e) => toDisk(e));
				expect(result.output).toBe(
					advanced.preprocess(advanced.link(diskEntries)),
				);
				expect(result.output).toBe(compile({ input: diskEntries }).code);
			}
		});

		test('Example 4 (shadow-quality): presets 0, 1, and 2 match advanced.preprocess', () => {
			const example = requireExample(registry, 'shadow-quality');
			const levels = ['0', '1', '2'] as const;

			for (let i = 0; i < levels.length; i += 1) {
				const level = levels[i];
				const result = runShowcaseExample(
					example,
					{ shadowQuality: level },
					preprocessWgsl,
				);

				expect(result.ok).toBe(true);
				expect(result.output).toContain('ambientIntensity: f32,');

				if (level === '0') {
					expect(result.output).not.toContain('shadowEnabled');
					expect(result.output).not.toContain('shadowResolution');
					expect(result.output).not.toContain('shadowCascades');
				} else if (level === '1') {
					expect(result.output).toContain('shadowEnabled: bool,');
					expect(result.output).not.toContain('shadowResolution');
					expect(result.output).not.toContain('shadowCascades');
				} else {
					expect(result.output).toContain('shadowEnabled: bool,');
					expect(result.output).toContain('shadowResolution: f32,');
					expect(result.output).toContain('shadowCascades: u32,');
				}

				expect(result.output).toBe(
					advanced.preprocess(result.plan.fixtures['main.wgsl']),
				);
			}
		});

		test('Example 5 (platform-mobile-desktop): desktop and mobile states match advanced.preprocess', () => {
			const example = requireExample(registry, 'platform-mobile-desktop');

			const desktopResult = runShowcaseExample(
				example,
				{ mobile: false },
				preprocessWgsl,
			);
			expect(desktopResult.ok).toBe(true);
			expect(desktopResult.output).toContain('@workgroup_size(128)');
			expect(desktopResult.output).toContain('16');
			expect(desktopResult.output).not.toContain('@workgroup_size(64)');
			expect(desktopResult.output).toBe(
				advanced.preprocess(desktopResult.plan.fixtures['main.wgsl']),
			);

			const mobileResult = runShowcaseExample(
				example,
				{ mobile: true },
				preprocessWgsl,
			);
			expect(mobileResult.ok).toBe(true);
			expect(mobileResult.output).toContain('@workgroup_size(64)');
			expect(mobileResult.output).toContain('4');
			expect(mobileResult.output).not.toContain('@workgroup_size(128)');
			expect(mobileResult.output).toBe(
				advanced.preprocess(mobileResult.plan.fixtures['main.wgsl']),
			);
		});

		test('Example 6 (shader-variants): all 4 toggle combinations match advanced.preprocess', () => {
			const example = requireExample(registry, 'shader-variants');
			const combinations: ReadonlyArray<{
				normalMapping: boolean;
				skinning: boolean;
			}> = [
				{ normalMapping: true, skinning: true },
				{ normalMapping: true, skinning: false },
				{ normalMapping: false, skinning: true },
				{ normalMapping: false, skinning: false },
			];

			for (let i = 0; i < combinations.length; i += 1) {
				const combo = combinations[i];
				const result = runShowcaseExample(example, combo, preprocessWgsl);

				expect(result.ok).toBe(true);
				expect(result.output).toContain('@vertex');
				expect(result.output).toContain('fn vs_main');

				if (combo.normalMapping) {
					expect(result.output).toContain('@location(2) tangent: vec4<f32>,');
					expect(result.output).toContain('@location(3) texcoord: vec2<f32>,');
				} else {
					expect(result.output).toContain('@location(2) texcoord: vec2<f32>,');
					expect(result.output).not.toContain('tangent');
				}

				if (combo.skinning) {
					expect(result.output).toContain('@location(4) joints: vec4<u32>,');
					expect(result.output).toContain('@location(5) weights: vec4<f32>,');
				} else {
					expect(result.output).not.toContain('joints');
					expect(result.output).not.toContain('weights');
				}

				expect(result.output).toBe(
					advanced.preprocess(result.plan.fixtures['main.wgsl']),
				);
			}
		});

		test('Example 7 (multi-format-output): all 4 output targets match Node compile() byte-for-byte', () => {
			const example = requireExample(registry, 'multi-format-output');

			const defaultResult = runShowcaseExample(
				example,
				undefined,
				preprocessWgsl,
			);
			expect(defaultResult.plan.format).toBe('js');
			expect(defaultResult.plan.exportType).toBe('esm');

			const targets: ReadonlyArray<{
				target: string;
				format: 'wgsl' | 'js' | 'ts';
				exportType?: 'esm' | 'commonjs';
			}> = [
				{ target: 'wgsl', format: 'wgsl' },
				{ target: 'js-esm', format: 'js', exportType: 'esm' },
				{ target: 'js-cjs', format: 'js', exportType: 'commonjs' },
				{ target: 'ts', format: 'ts' },
			];

			for (let i = 0; i < targets.length; i += 1) {
				const spec = targets[i];
				const runDir = path.join(tempDir, `fmt-${spec.target}`);
				const result = runShowcaseExample(
					example,
					{ target: spec.target },
					preprocessWgsl,
				);

				expect(result.ok).toBe(true);
				expect(result.outputLanguage).toBe(spec.format);

				if (spec.target === 'wgsl') {
					expect(result.output).toContain('1.25');
					expect(result.output).not.toContain('export default');
					expect(result.output).not.toContain('module.exports');
				} else if (spec.target === 'js-esm' || spec.target === 'ts') {
					expect(result.output.startsWith('export default `')).toBe(true);
					expect(result.output.endsWith('`;')).toBe(true);
					expect(result.output).toContain('\\\\');
					expect(result.output).toContain('\\`');
					expect(result.output).toContain('\\${');
				} else {
					expect(result.output.startsWith('module.exports = `')).toBe(true);
					expect(result.output.endsWith('`;')).toBe(true);
					expect(result.output).toContain('\\\\');
					expect(result.output).toContain('\\`');
					expect(result.output).toContain('\\${');
				}

				const toDisk = materializeFixtures(runDir, result.plan.fixtures);
				const nodeCompiled = compile({
					input: toDisk('main.wgsl'),
					format: spec.format,
					...(spec.exportType ? { exportType: spec.exportType } : {}),
				}).code;
				expect(result.output).toBe(nodeCompiled);
			}
		});

		test('Example 8 (transforms): none, minify, prettify, and obfuscate match Node compile() and report transformComparison', () => {
			const example = requireExample(registry, 'transforms');

			const defaultResult = runShowcaseExample(
				example,
				undefined,
				preprocessWgsl,
			);
			expect(defaultResult.plan.transform).toBe('minify');
			expect(defaultResult.plan.format).toBe('wgsl');

			const transforms: readonly ShowcaseTransform[] = [
				'none',
				'minify',
				'prettify',
				'obfuscate',
			];
			const outputsByTransform: Record<string, string> = {};

			for (let i = 0; i < transforms.length; i += 1) {
				const transform = transforms[i];
				const runDir = path.join(tempDir, `tr-${transform}`);
				const result = runShowcaseExample(
					example,
					{ transform },
					preprocessWgsl,
				);

				expect(result.ok).toBe(true);
				outputsByTransform[transform] = result.output;

				const toDisk = materializeFixtures(runDir, result.plan.fixtures);
				const nodeCode = compile({
					input: toDisk('main.wgsl'),
					...(transform === 'minify' ? { minify: true } : {}),
					...(transform === 'prettify' ? { prettify: true } : {}),
					...(transform === 'obfuscate' ? { obfuscate: true } : {}),
				}).code;
				expect(result.output).toBe(nodeCode);

				if (transform !== 'obfuscate') {
					expect(result.output).not.toMatch(/^\s*#binding\s+"[^"]+"/m);
					expect(result.output).not.toMatch(/^\s*#entrypoint\s+"[^"]+"/m);
				}
			}

			const baselineBytes = Buffer.byteLength(
				outputsByTransform.none,
				'utf8',
			);
			const minifyBytes = Buffer.byteLength(
				outputsByTransform.minify,
				'utf8',
			);
			const obfuscateBytes = Buffer.byteLength(
				outputsByTransform.obfuscate,
				'utf8',
			);
			expect(minifyBytes).toBeLessThan(baselineBytes);
			expect(obfuscateBytes).toBeLessThan(baselineBytes);

			const obfuscated = outputsByTransform.obfuscate;
			expect(obfuscated).toContain('//#!binding scene_uniforms ');
			expect(obfuscated).not.toContain('SceneUniforms');
			expect(obfuscated).not.toContain('shade_surface');
			expect(obfuscated).toContain('.rgb');
			expect(obfuscated).toContain('.a');
			expect(obfuscated).toMatch(/\bfn\s+main\s*\(/);

			expect(defaultResult.transformComparison).toBeDefined();
			const comparison = defaultResult.transformComparison ?? [];
			expect(comparison.map((c) => c.transform)).toEqual([
				'none',
				'minify',
				'prettify',
				'obfuscate',
			]);

			for (let i = 0; i < comparison.length; i += 1) {
				const entry = comparison[i];
				const expectedBytes = Buffer.byteLength(
					outputsByTransform[entry.transform],
					'utf8',
				);
				const expectedDelta = expectedBytes - baselineBytes;
				const expectedPct =
					Math.round(((expectedBytes - baselineBytes) / baselineBytes) * 1000) /
					10;

				expect(entry.bytes).toBe(expectedBytes);
				expect(entry.deltaBytes).toBe(expectedDelta);
				expect(entry.deltaPercent).toBe(expectedPct);
				expect(entry.preservesMainEntrypoint).toBe(true);
			}

			expect(comparison[0].deltaBytes).toBe(0);
			expect(comparison[1].deltaBytes).toBeLessThan(0);
			expect(comparison[3].deltaBytes).toBeLessThan(0);
		});

		test('Example 9 (missing-include): reports WgslPlusError at main.wgsl:2 matching Node advanced.link', () => {
			const example = requireExample(registry, 'missing-include');
			const result = runShowcaseExample(example, undefined, preprocessWgsl);

			expect(result.ok).toBe(false);
			expect(result.output).toBe('');
			expect(result.metrics.outputBytes).toBe(0);
			expect(result.metrics.lineCount).toBe(0);
			expect(result.diagnostic).toBeDefined();
			expect(result.diagnostic?.isWgslPlusError).toBe(true);
			expect(result.diagnostic?.file).toBe('main.wgsl');
			expect(result.diagnostic?.line).toBe(2);
			expect(result.diagnostic?.message).toContain('main.wgsl:2:');
			expect(result.diagnostic?.message).toContain(
				'Linked file not found: missing.wgsl in main.wgsl',
			);

			const toDisk = materializeFixtures(tempDir, result.plan.fixtures);
			const nodeErr = captureWgslPlusError(() =>
				advanced.link([toDisk('main.wgsl')]),
			);
			expect(nodeErr.line).toBe(2);
			expect(
				path.relative(tempDir, nodeErr.file ?? '').replace(/\\/g, '/'),
			).toBe('main.wgsl');
			expect(stripLocationPrefix(result.diagnostic?.message ?? '')).toBe(
				normalizeDiskPaths(stripLocationPrefix(nodeErr.message), tempDir),
			);
		});

		test('Example 10 (circular-include): reports WgslPlusError at b.wgsl:3 matching Node advanced.link', () => {
			const example = requireExample(registry, 'circular-include');
			const result = runShowcaseExample(example, undefined, preprocessWgsl);

			expect(result.ok).toBe(false);
			expect(result.diagnostic?.isWgslPlusError).toBe(true);
			expect(result.diagnostic?.file).toBe('b.wgsl');
			expect(result.diagnostic?.line).toBe(3);
			expect(result.diagnostic?.message).toContain('b.wgsl:3:');
			expect(result.diagnostic?.message).toContain(
				'Circular dependency detected: a.wgsl -> b.wgsl -> a.wgsl',
			);

			const toDisk = materializeFixtures(tempDir, result.plan.fixtures);
			const nodeErr = captureWgslPlusError(() =>
				advanced.link([toDisk('a.wgsl')]),
			);
			expect(nodeErr.line).toBe(3);
			expect(
				path.relative(tempDir, nodeErr.file ?? '').replace(/\\/g, '/'),
			).toBe('b.wgsl');
			expect(stripLocationPrefix(result.diagnostic?.message ?? '')).toBe(
				normalizeDiskPaths(stripLocationPrefix(nodeErr.message), tempDir),
			);
		});

		test('Example 11 (malformed-if): all 3 cases fail with exact line and message matching advanced.preprocess', () => {
			const example = requireExample(registry, 'malformed-if');
			const cases: ReadonlyArray<{
				caseId: string;
				entry: string;
				line: number;
			}> = [
				{ caseId: 'empty', entry: 'empty.wgsl', line: 2 },
				{ caseId: 'unbalanced', entry: 'unbalanced.wgsl', line: 1 },
				{ caseId: 'string-literal', entry: 'string-literal.wgsl', line: 1 },
			];

			for (let i = 0; i < cases.length; i += 1) {
				const spec = cases[i];
				const result = runShowcaseExample(
					example,
					{ case: spec.caseId },
					preprocessWgsl,
				);

				expect(result.ok).toBe(false);
				expect(result.plan.entry).toBe(spec.entry);
				expect(result.diagnostic?.isWgslPlusError).toBe(true);
				expect(result.diagnostic?.line).toBe(spec.line);

				const nodeErr = captureWgslPlusError(() =>
					advanced.preprocess(result.plan.fixtures[spec.entry]),
				);
				expect(nodeErr.line).toBe(spec.line);
				expect(result.diagnostic?.message).toBe(nodeErr.message);
			}
		});

		test('Example 12 (unexpected-include-after-link): malformed-after-link and unlinked-preprocess match Node', () => {
			const example = requireExample(
				registry,
				'unexpected-include-after-link',
			);

			const malformedResult = runShowcaseExample(
				example,
				{ scenario: 'malformed-after-link' },
				preprocessWgsl,
			);
			expect(malformedResult.plan.mode).toBe('link');
			expect(malformedResult.plan.entry).toBe('malformed.wgsl');
			expect(malformedResult.ok).toBe(false);
			expect(malformedResult.diagnostic?.isWgslPlusError).toBe(true);
			expect(malformedResult.diagnostic?.line).toBe(1);
			expect(malformedResult.diagnostic?.message).toContain(
				'Unexpected #include directive (includes must be resolved during linking)',
			);

			const toDisk = materializeFixtures(
				path.join(tempDir, 'malformed'),
				malformedResult.plan.fixtures,
			);
			const nodeCompileErr = captureWgslPlusError(() =>
				compile({ input: toDisk('malformed.wgsl') }),
			);
			expect(nodeCompileErr.line).toBe(1);
			expect(
				stripLocationPrefix(malformedResult.diagnostic?.message ?? ''),
			).toBe(stripLocationPrefix(nodeCompileErr.message));

			const unlinkedResult = runShowcaseExample(
				example,
				{ scenario: 'unlinked-preprocess' },
				preprocessWgsl,
			);
			expect(unlinkedResult.plan.mode).toBe('preprocess');
			expect(unlinkedResult.plan.entry).toBe('unlinked.wgsl');
			expect(unlinkedResult.ok).toBe(false);
			expect(unlinkedResult.diagnostic?.isWgslPlusError).toBe(true);
			expect(unlinkedResult.diagnostic?.line).toBe(1);
			expect(unlinkedResult.diagnostic?.message).toContain(
				'Unexpected #include directive (includes must be resolved during linking)',
			);

			const nodePreprocessErr = captureWgslPlusError(() =>
				advanced.preprocess(unlinkedResult.plan.fixtures['unlinked.wgsl']),
			);
			expect(nodePreprocessErr.line).toBe(1);
			expect(unlinkedResult.diagnostic?.message).toBe(
				nodePreprocessErr.message,
			);
		});
	});

	describe('Group 3: pure runner utilities, metrics, state isolation, and show code', () => {
		test('utf8ByteLength, countLines, and stripShaderConfigDirectives behave accurately', () => {
			const utf8Samples = ['', 'hello', 'café', 'a → b — c', '🚀 shader 🚀'];
			for (let i = 0; i < utf8Samples.length; i += 1) {
				const sample = utf8Samples[i];
				expect(utf8ByteLength(sample)).toBe(Buffer.byteLength(sample, 'utf8'));
			}

			expect(countLines('')).toBe(0);
			expect(countLines('single')).toBe(1);
			expect(countLines('a\nb\nc')).toBe(3);
			expect(countLines('a\r\nb\r\n')).toBe(3);
			expect(countLines('a\rb')).toBe(2);

			const wgslWithDirectives = [
				'#binding "scene_uniforms"',
				'  #entrypoint "main" // entry comment',
				'struct Uniforms { t: f32, };',
				'fn main() {}',
			].join('\n');
			expect(stripShaderConfigDirectives(wgslWithDirectives)).toBe(
				['struct Uniforms { t: f32, };', 'fn main() {}'].join('\n'),
			);
		});

		test('metrics compute wallTimeMs (including negative-delta clamping), exact inputBytes, outputBytes, and lineCount', () => {
			const example = requireExample(registry, 'shadow-quality');

			let ticks = [10, 14.5];
			let tickIndex = 0;
			const deterministicNow = (): number => {
				const val = ticks[tickIndex];
				tickIndex += 1;
				return val;
			};

			const result = runShowcaseExample(
				example,
				{ shadowQuality: '2' },
				preprocessWgsl,
				deterministicNow,
			);
			expect(result.ok).toBe(true);
			expect(result.metrics.wallTimeMs).toBe(4.5);

			const expectedInputBytes = Object.keys(result.plan.fixtures).reduce(
				(sum, key) =>
					sum + Buffer.byteLength(result.plan.fixtures[key], 'utf8'),
				0,
			);
			expect(result.metrics.inputBytes).toBe(expectedInputBytes);
			expect(result.metrics.outputBytes).toBe(
				Buffer.byteLength(result.output, 'utf8'),
			);
			expect(result.metrics.lineCount).toBe(countLines(result.output));

			ticks = [20, 15];
			tickIndex = 0;
			const clamped = runShowcaseExample(
				example,
				{ shadowQuality: '0' },
				preprocessWgsl,
				deterministicNow,
			);
			expect(clamped.metrics.wallTimeMs).toBe(0);
		});

		test('link-before-preprocess passes already-linked WGSL with zero active #include directives to preprocessFn', () => {
			const keysToVerify = ['diamond-include-once', 'multi-format-output'];

			for (let i = 0; i < keysToVerify.length; i += 1) {
				const example = requireExample(registry, keysToVerify[i]);
				const calls: string[] = [];
				const spyPreprocess = (code: string): string => {
					calls.push(code);
					return preprocessWgsl(code);
				};

				const result = runShowcaseExample(example, undefined, spyPreprocess);
				expect(result.ok).toBe(true);
				expect(calls).toHaveLength(1);
				expect(calls[0]).not.toMatch(/^\s*#include\s+"[^"]+"/m);
			}
		});

		test('execution, plan resolution, and control defaults allocate fresh state without mutating example fixtures', () => {
			const snapshots: Record<string, Record<string, string>> = {};
			for (let i = 0; i < registry.examples.length; i += 1) {
				const ex = registry.examples[i];
				snapshots[ex.key] = { ...ex.fixtures };
			}

			const diamond = requireExample(registry, 'diamond-include-once');
			const baselineRun = runShowcaseExample(
				diamond,
				undefined,
				preprocessWgsl,
			);

			const toggledRun = runShowcaseExample(
				diamond,
				{ inactiveFirst: true },
				preprocessWgsl,
			);
			toggledRun.plan.fixtures['main.wgsl'] = 'MUTATED';

			const multiEntry = requireExample(registry, 'multi-entry-link');
			const resolvedPlan = resolveExamplePlan(multiEntry, {
				entryOrder: 'fragment-first',
			});
			resolvedPlan.fixtures['vertex.wgsl'] = 'MUTATED';
			if (Array.isArray(resolvedPlan.entry)) {
				resolvedPlan.entry.push('mutated.wgsl');
			}

			const defaultsA = getDefaultControlValues(diamond);
			const defaultsB = getDefaultControlValues(diamond);
			expect(defaultsA).toEqual(defaultsB);
			expect(defaultsA).not.toBe(defaultsB);
			defaultsA.inactiveFirst = true;
			expect(getDefaultControlValues(diamond).inactiveFirst).toBe(false);

			for (let i = 0; i < registry.examples.length; i += 1) {
				const ex = registry.examples[i];
				expect(ex.fixtures).toEqual(snapshots[ex.key]);
			}

			const repeatRun = runShowcaseExample(diamond, undefined, preprocessWgsl);
			expect(repeatRun.output).toBe(baselineRun.output);
		});

		test('buildShowCodeSnippet emits real wgsl-plus API calls and commented fixture sections for all modes', () => {
			const shadowExample = requireExample(registry, 'shadow-quality');
			const shadowPlan = resolveExamplePlan(shadowExample, {
				shadowQuality: '1',
			});
			const shadowSnippet = buildShowCodeSnippet(shadowExample, shadowPlan);
			expect(shadowSnippet).toContain("import { advanced } from 'wgsl-plus';");
			expect(shadowSnippet).toContain('advanced.preprocess(source)');
			expect(shadowSnippet).toContain('// --- main.wgsl ---');
			expect(shadowSnippet).toContain('// #define SHADOW_QUALITY 1');

			const multiEntryExample = requireExample(registry, 'multi-entry-link');
			const multiEntryPlan = resolveExamplePlan(multiEntryExample, {
				entryOrder: 'fragment-first',
			});
			const multiEntrySnippet = buildShowCodeSnippet(
				multiEntryExample,
				multiEntryPlan,
			);
			expect(multiEntrySnippet).toContain(
				"import { advanced } from 'wgsl-plus';",
			);
			expect(multiEntrySnippet).toContain(
				'advanced.link(["fragment.wgsl", "vertex.wgsl"])',
			);
			expect(multiEntrySnippet).toContain('advanced.preprocess(linked)');
			expect(multiEntrySnippet).toContain('// --- vertex.wgsl ---');
			expect(multiEntrySnippet).toContain('// --- fragment.wgsl ---');
			expect(multiEntrySnippet).toContain('// --- shared.wgsl ---');

			const multiFormatExample = requireExample(
				registry,
				'multi-format-output',
			);
			const cjsPlan = resolveExamplePlan(multiFormatExample, {
				target: 'js-cjs',
			});
			const cjsSnippet = buildShowCodeSnippet(multiFormatExample, cjsPlan);
			expect(cjsSnippet).toContain("import { compile } from 'wgsl-plus';");
			expect(cjsSnippet).toContain('compile({');
			expect(cjsSnippet).toContain('input: "main.wgsl"');
			expect(cjsSnippet).toContain('format: "js"');
			expect(cjsSnippet).toContain('exportType: "commonjs"');
			expect(cjsSnippet).toContain('// --- main.wgsl ---');
			expect(cjsSnippet).toContain('// --- palette.wgsl ---');

			const transformsExample = requireExample(registry, 'transforms');
			const transformFlags: ReadonlyArray<{
				transform: ShowcaseTransform;
				expectedFlag?: string;
			}> = [
				{ transform: 'none' },
				{ transform: 'minify', expectedFlag: 'minify: true,' },
				{ transform: 'prettify', expectedFlag: 'prettify: true,' },
				{ transform: 'obfuscate', expectedFlag: 'obfuscate: true,' },
			];

			for (let i = 0; i < transformFlags.length; i += 1) {
				const spec = transformFlags[i];
				const plan = resolveExamplePlan(transformsExample, {
					transform: spec.transform,
				});
				const snippet = buildShowCodeSnippet(transformsExample, plan);
				expect(snippet).toContain("import { compile } from 'wgsl-plus';");
				expect(snippet).not.toContain('exportType:');
				if (spec.expectedFlag) {
					expect(snippet).toContain(spec.expectedFlag);
				} else {
					expect(snippet).not.toContain('minify: true');
					expect(snippet).not.toContain('prettify: true');
					expect(snippet).not.toContain('obfuscate: true');
				}
			}
		});
	});

	describe('Group 4: static HTML, CSS, TS contracts and browser import boundaries', () => {
		test('site/showcase.html preserves Phase 1 chrome, relative URLs, Node API notice, and ARIA hooks', () => {
			const html = fs.readFileSync(
				path.join(SITE_DIR, 'showcase.html'),
				'utf8',
			);

			expect(html).toMatch(/<html\s+lang="en">/i);
			expect(html).toMatch(/<title>[^<]+<\/title>/i);
			expect(html).toMatch(
				/<meta[\s\S]*?name="description"[\s\S]*?content="[^"]+"/i,
			);
			expect(html).toContain('class="skip-link" href="#main-content"');
			expect(html).toContain('<body data-page="examples">');
			expect(html).toContain(
				`<a class="brand-link" href="${BRAND.href}">${BRAND.label}</a>`,
			);

			for (let i = 0; i < NAV_LINKS.length; i += 1) {
				expect(html).toContain(`href="${NAV_LINKS[i].href}"`);
			}

			const currentMatches = html.match(/aria-current="page"/g) ?? [];
			expect(currentMatches).toHaveLength(1);
			expect(html).toMatch(
				/<a[^>]*href="showcase\.html"[^>]*aria-current="page"/,
			);

			expect(html).toContain(FOOTER_META.license);
			expect(html).toContain(FOOTER_META.copyrightYear);
			expect(html).toContain(FOOTER_META.author);
			expect(html).toContain(FOOTER_META.repoUrl);
			expect(html).toContain(FOOTER_META.issuesUrl);
			expect(html).toContain(FOOTER_META.npmUrl);
			expect(html).toContain(FOOTER_META.related.label);

			expect(html).toContain('href="./styles/site-base.css"');
			expect(html).toContain('href="./styles/examples-styles.css"');
			expect(html).toContain('<script type="module" src="./showcase.ts"></script>');
			expect(html).not.toContain('./scripts/chrome-entry.ts');

			const urls = extractUrls(html);
			expect(urls.length).toBeGreaterThan(0);
			for (let i = 0; i < urls.length; i += 1) {
				const url = urls[i];
				if (
					url.startsWith('https://') ||
					url.startsWith('http://') ||
					url.startsWith('#')
				) {
					continue;
				}
				expect(url.startsWith('/')).toBe(false);
			}

			const noticeMatch = html.match(
				/<div[^>]*id="showcase-node-notice"[^>]*>([\s\S]*?)<\/div>/,
			);
			expect(noticeMatch).not.toBeNull();
			const noticeText = noticeMatch?.[1] ?? '';
			expect(noticeText).toContain('wgsl-plus');
			expect(noticeText).toContain('CLI');
			expect(noticeText).toContain('compile');
			expect(noticeText).toContain('advanced.link');
			expect(noticeText).toContain('Node.js');

			const requiredSnippets = [
				'id="showcase-sidebar-toggle"',
				'aria-expanded="false"',
				'aria-controls="showcase-sidebar"',
				'id="showcase-sidebar"',
				'id="showcase-main"',
				'aria-labelledby="showcase-title"',
				'id="showcase-not-found"',
				'id="showcase-title"',
				'id="showcase-description"',
				'id="showcase-controls"',
				'id="showcase-reset"',
				'id="showcase-toggle-code"',
				'aria-controls="showcase-code-panel"',
				'id="showcase-metrics"',
				'id="showcase-transform-comparison"',
				'id="showcase-file-tabs"',
				'role="tablist"',
				'id="showcase-input-panel"',
				'role="tabpanel"',
				'id="showcase-output-panel"',
				'aria-live="polite"',
				'id="showcase-code-panel"',
				'id="showcase-copy-code"',
				'id="showcase-copy-status"',
			];
			for (let i = 0; i < requiredSnippets.length; i += 1) {
				expect(html).toContain(requiredSnippets[i]);
			}

			expect(html).toMatch(/id="showcase-code-panel"[^>]*hidden/);
		});

		test('site/styles/examples-styles.css defines syntax tokens, focus styles, reduced motion, and responsive breakpoints', () => {
			const css = fs.readFileSync(
				path.join(SITE_DIR, 'styles', 'examples-styles.css'),
				'utf8',
			);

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

			expect(css).toContain(':focus-visible');
			expect(css).toContain('@keyframes showcase-output-reveal');
			expect(css).toContain('.showcase-pane-body.is-updating');
			expect(css).toContain('.showcase-pane-output.is-error');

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
			const desktopStart = css.indexOf('@media (min-width: 1200px)');
			const desktopEnd = css.indexOf('@media (min-width: 769px)');
			const desktopSection = css.slice(desktopStart, desktopEnd);
			expect(desktopSection).toContain('max-width: 1280px');
			expect(desktopSection).toContain('.showcase-panes');
			expect(desktopSection).toContain('repeat(2');
		});

		test('site/showcase.ts wires Vite glob/alias, chrome, routing, controls, tabs, clipboard, and output animation', () => {
			const showcaseTs = fs.readFileSync(
				path.join(SITE_DIR, 'showcase.ts'),
				'utf8',
			);

			expect(showcaseTs).toMatch(
				/import\s+preprocessWgsl\s+from\s+['"]wgsl-plus-preprocess['"]/,
			);
			expect(showcaseTs).toContain("import.meta.glob<string>(");
			expect(showcaseTs).toContain("'./examples/fixtures/**/*.wgsl'");
			expect(showcaseTs).toContain("query: '?raw'");

			const requiredTokens = [
				"mountChrome('examples', document)",
				'normalizeFixtureGlobMap',
				'createShowcaseRegistry',
				'resolveShowcaseRoute',
				'renderShowcaseSidebar',
				'runShowcaseExample',
				'buildShowCodeSnippet',
				'renderMarkdown',
				'highlightCode',
				'escapeHtml',
				'hashchange',
				'Escape',
				'ArrowLeft',
				'ArrowRight',
				'Home',
				'End',
				'navigator.clipboard',
				"createElement('textarea')",
				'is-updating',
				'animationend',
			];
			for (let i = 0; i < requiredTokens.length; i += 1) {
				expect(showcaseTs).toContain(requiredTokens[i]);
			}
		});

		test('all 9 Phase 4 browser modules contain zero Node built-in or Node-only src/ module imports', () => {
			const browserModuleFiles = [
				'showcase.ts',
				'examples/types.ts',
				'examples/runner.ts',
				'examples/registry.ts',
				'examples/categories/fixture-helpers.ts',
				'examples/categories/composition-examples.ts',
				'examples/categories/conditional-examples.ts',
				'examples/categories/output-examples.ts',
				'examples/categories/diagnostics-examples.ts',
			];

			const forbiddenImportPatterns: readonly RegExp[] = [
				/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"](?:node:)?(?:fs|path|os|child_process|crypto|http|https|url|vm)(?:\/[^'"]*)?['"]/m,
				/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"]node:[^'"]+['"]/m,
				/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"][^'"]*src\/(?:index|advanced|compile|tools\/link|tools\/generate-output)(?:\.[jt]s)?['"]/m,
				/^\s*import\s*\(\s*['"](?:node:|fs|path|os|child_process|crypto|http|https|url|vm|[^'"]*src\/(?:index|advanced|compile|tools\/link|tools\/generate-output))/m,
				/\brequire\s*\(\s*['"](?:node:|fs|path|os|child_process|crypto|http|https|url|vm|[^'"]*src\/(?:index|advanced|compile|tools\/link|tools\/generate-output))/m,
			];

			for (let i = 0; i < browserModuleFiles.length; i += 1) {
				const relPath = browserModuleFiles[i];
				const source = fs.readFileSync(path.join(SITE_DIR, relPath), 'utf8');
				for (let j = 0; j < forbiddenImportPatterns.length; j += 1) {
					expect({
						file: relPath,
						patternIndex: j,
						matched: forbiddenImportPatterns[j].test(source),
					}).toEqual({
						file: relPath,
						patternIndex: j,
						matched: false,
					});
				}
			}
		});

		test('all 8 Jest-imported pure modules under site/examples/ avoid Vite syntax, DOM globals, and ES2017+/ES2021+ methods', () => {
			const jestPureModules = [
				'examples/types.ts',
				'examples/runner.ts',
				'examples/registry.ts',
				'examples/categories/fixture-helpers.ts',
				'examples/categories/composition-examples.ts',
				'examples/categories/conditional-examples.ts',
				'examples/categories/output-examples.ts',
				'examples/categories/diagnostics-examples.ts',
			];

			const forbiddenTokens: readonly string[] = [
				'import.meta.glob',
				'?raw',
				"'wgsl-plus-preprocess'",
				'"wgsl-plus-preprocess"',
				'window.',
				'document.',
				'Object.entries(',
				'Object.values(',
				'.replaceAll(',
				'.at(',
				'Object.hasOwn(',
			];

			for (let i = 0; i < jestPureModules.length; i += 1) {
				const relPath = jestPureModules[i];
				const source = fs
					.readFileSync(path.join(SITE_DIR, relPath), 'utf8')
					.replace(/\/\*[\s\S]*?\*\//g, '')
					.replace(/^\s*\/\/.*$/gm, '');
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
	});
});
