import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type UnreadableState = {
	/** Paths that throw EACCES from readFileSync. */
	readPaths: Set<string>;
	/** Paths that throw EACCES from existsSync/statSync (e.g. no search permission). */
	statPaths: Set<string>;
};

jest.mock('fs', () => {
	const actual = jest.requireActual('fs') as typeof fs;
	const state: UnreadableState = {
		readPaths: new Set<string>(),
		statPaths: new Set<string>(),
	};
	(globalThis as { __wgslUnreadableSources?: UnreadableState }).__wgslUnreadableSources = state;

	const denyAccess = (file: fs.PathOrFileDescriptor, op: string): never => {
		const resolved = path.resolve(String(file));
		const error = new Error(
			`EACCES: permission denied, ${op} '${resolved}'`,
		) as NodeJS.ErrnoException;
		error.code = 'EACCES';
		throw error;
	};

	return {
		...actual,
		existsSync: (file: fs.PathLike) => {
			const resolved = path.resolve(String(file));
			if (state.statPaths.has(resolved)) {
				return false;
			}
			return actual.existsSync(file);
		},
		statSync: (file: fs.PathLike, options?: Parameters<typeof fs.statSync>[1]) => {
			const resolved = path.resolve(String(file));
			if (state.statPaths.has(resolved)) {
				return denyAccess(file, 'stat');
			}
			return actual.statSync(file, options as fs.StatSyncOptions);
		},
		readFileSync: (file: fs.PathOrFileDescriptor, options?: Parameters<typeof fs.readFileSync>[1]) => {
			const resolved = path.resolve(String(file));
			if (state.readPaths.has(resolved)) {
				return denyAccess(file, 'open');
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
		unreadableState().readPaths.clear();
		unreadableState().statPaths.clear();
	});

	afterEach(() => {
		unreadableState().readPaths.clear();
		unreadableState().statPaths.clear();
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
		unreadableState().readPaths.add(path.resolve(unreadable));

		expect(() => compile({
			input: root,
			output: nested,
		})).toThrow(/unable to read|EACCES|permission/i);

		expect(actualFs.readFileSync(nested, 'utf8')).toBe(nestedOriginal);
	});

	test('fails closed when existsSync would hide EACCES on an inactive include', () => {
		const hidden = path.join(tempDir, 'hidden', 'a.wgsl');
		const nested = path.join(tempDir, 'b.wgsl');
		const root = path.join(tempDir, 'main.wgsl');
		const nestedOriginal = 'fn nested() {}\n';

		actualFs.mkdirSync(path.dirname(hidden), { recursive: true });
		actualFs.writeFileSync(nested, nestedOriginal);
		actualFs.writeFileSync(hidden, '#include "../b.wgsl"\nfn a() {}\n');
		actualFs.writeFileSync(
			root,
			'#if 0\n#include "hidden/a.wgsl"\n#endif\nfn main() {}\n',
		);
		// Simulate a path that existsSync treats as absent due to EACCES
		// (e.g. parent directory without search permission).
		unreadableState().statPaths.add(path.resolve(hidden));

		expect(() => compile({
			input: root,
			output: nested,
		})).toThrow(/unable to read|EACCES|permission/i);

		expect(actualFs.readFileSync(nested, 'utf8')).toBe(nestedOriginal);
	});
});
