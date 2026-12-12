#!/usr/bin/env node

import { program } from 'commander';
import { compile } from './compile';

const VERSION = '1.0.1';

// CLI setup
program
	.name('wgsl-plus')
	.description('A WGSL compiler with linking and multi-format output')
	.version(VERSION)
	.arguments('<importFiles...>')
	.requiredOption('-o, --output <path>', 'Specify the output file path')
	.option('-t, --export-type <type>', 'Export type for .js outputs (esm or commonjs)')
	.option('-b, --obfuscate', 'Obfuscate variable names in the output')
	.option('-m, --minify', 'Minify the output')
	.option('-p, --prettify', 'Prettify the output')
	.action((importFiles: string[], options: {
		output: string;
		exportType?: string;
		obfuscate?: boolean;
		minify?: boolean;
		prettify?: boolean;
	}) => {
		try {
			compile({
				input: importFiles,
				output: options.output,
				exportType: options.exportType as 'esm' | 'commonjs' | undefined,
				obfuscate: options.obfuscate,
				minify: options.minify,
				prettify: options.prettify,
			});
		} catch (error) {
			console.error(`Error: ${(error as Error).message}`);
			process.exit(1);
		}
	});

// Additional help text
program.on('--help', () => {
	console.log('\nExamples:');
	console.log('  npx wgsl-plus input.wgsl -o output.wgsl');
	console.log('  npx wgsl-plus a.wgsl b.wgsl -o output.js --export-type esm');
	console.log('  npx wgsl-plus input.wgsl -o output.wgsl --obfuscate');
	console.log('\nNotes:');
	console.log('  • Input files must be .wgsl files.');
	console.log('  • Output file must be .wgsl, .js, or .ts.');
	console.log('  • --export-type is optional for .js outputs. Use commonjs or esm. Default is esm.');
	console.log('  • Use one or none of --obfuscate, --prettify, or --minify to transform output.');
});

program.parse();
