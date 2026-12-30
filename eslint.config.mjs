import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
	{
		ignores: ['dist/**', 'dist-site/**', 'node_modules/**'],
	},
	js.configs.recommended,
	...tseslint.configs.recommended,
	{
		files: ['site/**/*.ts'],
		ignores: ['site/tests/**'],
		languageOptions: {
			globals: globals.browser,
		},
		rules: {
			'no-restricted-imports': [
				'error',
				{
					paths: [
						{
							name: 'fs',
							message: 'Node built-in fs cannot be imported in browser code.',
						},
						{
							name: 'path',
							message: 'Node built-in path cannot be imported in browser code.',
						},
						{
							name: 'node:fs',
							message: 'Node built-in node:fs cannot be imported in browser code.',
						},
						{
							name: 'node:path',
							message: 'Node built-in node:path cannot be imported in browser code.',
						},
					],
					patterns: [
						{
							group: [
								'**/src/index',
								'**/src/index.*',
								'**/src/advanced',
								'**/src/advanced.*',
								'**/src/compile',
								'**/src/compile.*',
								'**/src/tools/link',
								'**/src/tools/link.*',
								'**/src/tools/generate-output',
								'**/src/tools/generate-output.*',
								'node:*',
							],
							message:
								'Browser code must not import Node-only library entrypoints or Node built-ins.',
						},
					],
				},
			],
		},
	},
	{
		files: ['site/tests/**/*.ts'],
		languageOptions: {
			globals: {
				...globals.node,
				...globals.jest,
			},
		},
	},
	{
		files: ['vite.config.ts', 'scripts/**/*.{mjs,ts}'],
		languageOptions: {
			sourceType: 'module',
			globals: globals.node,
		},
	},
	{
		files: ['scripts/**/*.js'],
		languageOptions: {
			sourceType: 'commonjs',
			globals: globals.node,
		},
		rules: {
			'@typescript-eslint/no-require-imports': 'off',
		},
	},
);
