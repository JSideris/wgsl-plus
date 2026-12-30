/**
 * Pure, ES6-compatible helpers for selecting and cloning showcase virtual
 * `.wgsl` fixtures from an injected normalized fixture map.
 */
export function pickFixtures(
	fixturesByPath: Readonly<Record<string, string>>,
	exampleKey: string,
	virtualPaths: readonly string[],
): Record<string, string> {
	const selected: Record<string, string> = {};
	for (let i = 0; i < virtualPaths.length; i += 1) {
		const relPath = virtualPaths[i];
		const fullKey = `${exampleKey}/${relPath}`;
		const content = fixturesByPath[fullKey];
		if (content === undefined) {
			throw new Error(`Missing showcase fixture: ${fullKey}`);
		}
		selected[relPath] = content;
	}
	return selected;
}

export function cloneFixtures(
	baseFixtures: Readonly<Record<string, string>>,
): Record<string, string> {
	const clone: Record<string, string> = {};
	const keys = Object.keys(baseFixtures);
	for (let i = 0; i < keys.length; i += 1) {
		const key = keys[i];
		clone[key] = baseFixtures[key];
	}
	return clone;
}
