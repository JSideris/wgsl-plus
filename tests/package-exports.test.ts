import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';

const packageRoot = path.resolve(__dirname, '..');
const packageJsonPath = path.join(packageRoot, 'package.json');

describe('package exports and packaging', () => {
	const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));

	test('package.json main points at the built entry', () => {
		expect(pkg.main).toBe('./dist/index.js');
	});

	test('package.json types points at declaration entry', () => {
		expect(pkg.types).toBe('./dist/index.d.ts');
	});

	test('package.json exports map supports require and import', () => {
		expect(pkg.exports).toBeDefined();
		expect(pkg.exports['.']).toBeDefined();

		const entry = pkg.exports['.'];
		expect(entry.types || entry.require || entry.import || entry.default).toBeTruthy();

		const requireTarget = typeof entry === 'string' ? entry : (entry.require || entry.default);
		const importTarget = typeof entry === 'string' ? entry : (entry.import || entry.default);
		const typesTarget = typeof entry === 'string' ? undefined : entry.types;

		expect(requireTarget).toMatch(/dist\/index\.js$/);
		expect(importTarget).toMatch(/dist\/index\.js$/);
		if (typesTarget) {
			expect(typesTarget).toMatch(/dist\/index\.d\.ts$/);
		}
	});

	test('package.json files includes dist for clean publishing', () => {
		expect(Array.isArray(pkg.files)).toBe(true);
		expect(pkg.files).toEqual(expect.arrayContaining(['dist']));
	});

	test('package.json prepublishOnly builds the package', () => {
		expect(pkg.scripts.prepublishOnly).toMatch(/build/);
	});

	test('bin points at dist/cli.js and the built file exists after build', () => {
		expect(pkg.bin['wgsl-plus']).toBe('./dist/cli.js');

		execFileSync('npm', ['run', 'build'], {
			cwd: packageRoot,
			stdio: 'pipe',
		});

		const binPath = path.join(packageRoot, 'dist', 'cli.js');
		expect(fs.existsSync(binPath)).toBe(true);

		const shebang = fs.readFileSync(binPath, 'utf8').split('\n')[0];
		expect(shebang).toMatch(/^#!/);
	});

	test('CommonJS require resolves compile and advanced', () => {
		execFileSync('npm', ['run', 'build'], {
			cwd: packageRoot,
			stdio: 'pipe',
		});

		const script = `
			const path = require('path');
			const mod = require(${JSON.stringify(path.join(packageRoot, 'dist', 'index.js'))});
			if (typeof mod.compile !== 'function') process.exit(2);
			if (!mod.advanced || typeof mod.advanced.preprocess !== 'function') process.exit(3);
			if (typeof mod.advanced.link !== 'function') process.exit(4);
			console.log('cjs-ok');
		`;

		const output = execFileSync(process.execPath, ['-e', script], {
			encoding: 'utf8',
		});
		expect(output.trim()).toBe('cjs-ok');
	});

	test('ESM import resolves compile and advanced from package exports', () => {
		execFileSync('npm', ['run', 'build'], {
			cwd: packageRoot,
			stdio: 'pipe',
		});

		const scriptPath = path.join(packageRoot, 'dist', '_esm-smoke.mjs');
		fs.writeFileSync(scriptPath, `
			import { createRequire } from 'module';
			import { pathToFileURL } from 'url';
			const require = createRequire(import.meta.url);
			const pkgPath = ${JSON.stringify(packageRoot)};
			const entry = pathToFileURL(require('path').join(pkgPath, 'dist', 'index.js')).href;
			const mod = await import(entry);
			if (typeof mod.compile !== 'function') process.exit(2);
			if (!mod.advanced || typeof mod.advanced.preprocess !== 'function') process.exit(3);
			if (typeof mod.advanced.link !== 'function') process.exit(4);
			console.log('esm-ok');
		`);

		try {
			const output = execFileSync(process.execPath, [scriptPath], {
				encoding: 'utf8',
			});
			expect(output.trim()).toBe('esm-ok');
		} finally {
			fs.rmSync(scriptPath, { force: true });
		}
	});

	test('CLI bin runs and prints help', () => {
		execFileSync('npm', ['run', 'build'], {
			cwd: packageRoot,
			stdio: 'pipe',
		});

		const binPath = path.join(packageRoot, 'dist', 'cli.js');
		const output = execFileSync(process.execPath, [binPath, '--help'], {
			encoding: 'utf8',
		});

		expect(output).toContain('wgsl-plus');
		expect(output).toContain('--output');
	});
});
