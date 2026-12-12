import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type UnreadableState = { paths: Set<string> };

jest.mock('fs', () => {
	const actual = jest.requireActual('fs') as typeof fs;
	const state: UnreadableState = { paths: new Set<string>() };
	(globalThis as { __wgslUnreadableSources?: UnreadableState }).__wgslUnreadableSources = state;

	return {
		...actual,
		readFileSync: (file: fs.PathOrFileDescriptor, options?: Parameters<typeof fs.readFileSync>[1]) => {
			const resolved = path.resolve(String(file));
			if (state.paths.has(resolved)) {
				const error = new Error(
					`EACCES: permission denied, open '${resolved}'`,
				) as NodeJS.ErrnoException;
				error.code = 'EACCES';
				throw error;
			}
			return actual.readFileSync(file, options as BufferEncoding);
		},
	};
});

import { compile } from '../src/index';

function unreadableState(): UnreadableState {
	const state = (globalThis as { __wgslUnreadableSources?: UnreadableState }).__wgslUnreadableSources;
	if (!state) {
		throw new Error('fs mock state was not initialized');
	}
	return state;
}

describe('collectLinkedSources unreadable inactive includes', () => {
	let tempDir: string;
	const actualFs = jest.requireActual('fs') as typeof fs;

	beforeEach(() => {
		tempDir = actualFs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-unreadable-'));
		unreadableState().paths.clear();
	});

	afterEach(() => {
		unreadableState().paths.clear();
		actualFs.rmSync(tempDir, { recursive: true, force: true });
	});

	test('fails closed when an inactive include file is unreadable and output is set', () => {
		const unreadable = path.join(tempDir, 'a.wgsl');
		const nested = path.join(tempDir, 'b.wgsl');
		const root = path.join(tempDir, 'main.wgsl');
		const nestedOriginal = 'fn nested() {}\n';

		actualFs.writeFileSync(nested, nestedOriginal);
		actualFs.writeFileSync(unreadable, '#include "b.wgsl"\nfn a() {}\n');
		actualFs.writeFileSync(
			root,
			'#if 0\n#include "a.wgsl"\n#endif\nfn main() {}\n',
		);
		unreadableState().paths.add(path.resolve(unreadable));

		expect(() => compile({
			input: root,
			output: nested,
		})).toThrow(/unable to read|EACCES|permission/i);

		expect(actualFs.readFileSync(nested, 'utf8')).toBe(nestedOriginal);
	});
});
