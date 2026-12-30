import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const repoRoot = dirname(fileURLToPath(import.meta.url));

function emitNojekyll(): Plugin {
	let outDir = resolve(repoRoot, 'dist-site');
	return {
		name: 'emit-nojekyll',
		configResolved(config) {
			outDir = resolve(config.root, config.build.outDir);
		},
		closeBundle() {
			mkdirSync(outDir, { recursive: true });
			writeFileSync(resolve(outDir, '.nojekyll'), '');
		},
	};
}

export default defineConfig({
	root: 'site',
	base: './',
	plugins: [emitNojekyll()],
	build: {
		outDir: '../dist-site',
		emptyOutDir: true,
		rollupOptions: {
			input: {
				main: resolve(repoRoot, 'site/index.html'),
				documentation: resolve(repoRoot, 'site/documentation.html'),
				showcase: resolve(repoRoot, 'site/showcase.html'),
				benchmarks: resolve(repoRoot, 'site/benchmarks.html'),
			},
		},
	},
	resolve: {
		alias: {
			// Browser-safe string-only preprocessor. Never alias src/index.ts,
			// src/advanced.ts, src/compile.ts, src/tools/link.ts, or src/tools/generate-output.ts.
			'wgsl-plus-preprocess': resolve(
				repoRoot,
				'src/tools/preprocessing/preprocess-wgsl.ts',
			),
		},
	},
});
