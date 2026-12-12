import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

const packageRoot = path.resolve(__dirname, '..');

describe('TypeScript type exports', () => {
	test('declaration files are emitted for the public API', () => {
		execFileSync('npm', ['run', 'build'], {
			cwd: packageRoot,
			stdio: 'pipe',
		});

		const indexDts = path.join(packageRoot, 'dist', 'index.d.ts');
		expect(fs.existsSync(indexDts)).toBe(true);

		const contents = fs.readFileSync(indexDts, 'utf8');
		expect(contents).toMatch(/compile/);
		expect(contents).toMatch(/advanced/);
		expect(contents).toMatch(/CompileOptions/);
		expect(contents).toMatch(/CompileResult/);
		expect(contents).toMatch(/WgslPlusError/);
	});

	test('a TypeScript consumer can type-check against package types', () => {
		execFileSync('npm', ['run', 'build'], {
			cwd: packageRoot,
			stdio: 'pipe',
		});

		const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wgsl-plus-types-'));
		const consumerFile = path.join(tempDir, 'consumer.ts');
		const tsconfigFile = path.join(tempDir, 'tsconfig.json');

		fs.writeFileSync(consumerFile, `
import {
	compile,
	advanced,
	CompileOptions,
	CompileResult,
	WgslPlusError,
} from ${JSON.stringify(path.join(packageRoot, 'dist', 'index'))};

const options: CompileOptions = {
	input: 'shader.wgsl',
	minify: true,
	format: 'wgsl',
};

const result: CompileResult = compile(options);
const code: string = result.code;
const preprocessed: string = advanced.preprocess('#define A 1\\nconst x = A;');
const linked: string = advanced.link(['shader.wgsl']);
const err: WgslPlusError = new WgslPlusError('demo', { file: 'x.wgsl', line: 1, column: 2 });

void code;
void preprocessed;
void linked;
void err;
`);

		fs.writeFileSync(tsconfigFile, JSON.stringify({
			compilerOptions: {
				target: 'ES2020',
				module: 'commonjs',
				moduleResolution: 'node',
				strict: true,
				esModuleInterop: true,
				skipLibCheck: true,
				noEmit: true,
			},
			files: [consumerFile],
		}, null, '\t'));

		try {
			execFileSync(
				path.join(packageRoot, 'node_modules', '.bin', 'tsc'),
				['-p', tsconfigFile],
				{
					cwd: tempDir,
					stdio: 'pipe',
					encoding: 'utf8',
				},
			);
		} finally {
			fs.rmSync(tempDir, { recursive: true, force: true });
		}
	});
});
