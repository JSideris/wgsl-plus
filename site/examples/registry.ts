import type {
	ShowcaseCategory,
	ShowcaseExample,
	ShowcaseRegistry,
} from './types';
import { createCompositionCategory } from './categories/composition-examples';
import { createConditionalCategory } from './categories/conditional-examples';
import { createOutputCategory } from './categories/output-examples';
import { createDiagnosticsCategory } from './categories/diagnostics-examples';

/**
 * Normalize Vite `import.meta.glob` or disk-loaded fixture map keys into
 * canonical `<example-key>/<relative-file>.wgsl` paths.
 */
export function normalizeFixtureGlobMap(
	rawModules: Readonly<Record<string, string>>,
): Record<string, string> {
	const normalized: Record<string, string> = {};
	const keys = Object.keys(rawModules);

	for (let i = 0; i < keys.length; i += 1) {
		const rawKey = keys[i];
		const cleanKey = rawKey
			.replace(/\\/g, '/')
			.replace(/^(?:\.?\/)*(?:site\/)?examples\/fixtures\//, '')
			.replace(/^(?:\.\/)+/, '')
			.replace(/^\/+/, '');
		normalized[cleanKey] = rawModules[rawKey];
	}

	return normalized;
}

/**
 * Assemble all 4 canonical showcase categories and 12 library-verified examples
 * from an injected normalized fixture map, validating unique IDs and keys.
 */
export function createShowcaseRegistry(
	fixturesByPath: Readonly<Record<string, string>>,
): ShowcaseRegistry {
	const categories: ShowcaseCategory[] = [
		createCompositionCategory(fixturesByPath),
		createConditionalCategory(fixturesByPath),
		createOutputCategory(fixturesByPath),
		createDiagnosticsCategory(fixturesByPath),
	];

	const seenCategories = new Set<string>();
	const seenExampleKeys = new Set<string>();
	const examples: ShowcaseExample[] = [];

	for (let i = 0; i < categories.length; i += 1) {
		const category = categories[i];
		if (seenCategories.has(category.id)) {
			throw new Error(`Duplicate showcase category id: ${category.id}`);
		}
		seenCategories.add(category.id);

		for (let j = 0; j < category.examples.length; j += 1) {
			const example = category.examples[j];
			if (example.category !== category.id) {
				throw new Error(
					`Showcase example "${example.key}" has category "${example.category}", expected "${category.id}"`,
				);
			}
			if (seenExampleKeys.has(example.key)) {
				throw new Error(`Duplicate showcase example key: ${example.key}`);
			}
			seenExampleKeys.add(example.key);
			examples.push(example);
		}
	}

	return {
		categories,
		examples,
	};
}

/**
 * Perform an exact key lookup against the showcase registry.
 */
export function findExampleByKey(
	registry: ShowcaseRegistry,
	key: string,
): ShowcaseExample | undefined {
	for (let i = 0; i < registry.examples.length; i += 1) {
		const example = registry.examples[i];
		if (example.key === key) {
			return example;
		}
	}
	return undefined;
}
