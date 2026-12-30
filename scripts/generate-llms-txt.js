'use strict';

const fs = require('node:fs');
const path = require('node:path');

const EXCLUDED_DOC_PATHS = new Set(['roadmap/website-spec.md']);

function isExcludedDocPath(docRelPath) {
	if (!docRelPath || typeof docRelPath !== 'string') {
		return true;
	}
	const normalized = docRelPath.replace(/\\/g, '/').replace(/^\.\//, '');
	if (
		!normalized ||
		path.isAbsolute(docRelPath) ||
		path.isAbsolute(normalized) ||
		normalized.startsWith('/') ||
		normalized.includes('..')
	) {
		return true;
	}
	const lower = normalized.toLowerCase();
	return (
		EXCLUDED_DOC_PATHS.has(lower) ||
		lower.endsWith('website-spec.md')
	);
}

/**
 * Parses `docs/structure.md` entries of the form:
 *   - `introduction.md`: Introduction
 * Returns an ordered array of `{ file, title, slug }` excluding specification docs.
 */
function parseStructureMarkdown(markdown) {
	const entries = [];
	const seen = new Set();
	const lines = markdown.split(/\r\n|\r|\n/);

	for (const line of lines) {
		const match = line.match(/^\s*-\s+`([^`]+\.md)`\s*:\s*(.+?)\s*$/);
		if (!match) {
			continue;
		}
		const rawEntry = match[1].trim();
		const rawFile = rawEntry.replace(/\\/g, '/').replace(/^\.\//, '');
		const title = match[2].trim();

		if (isExcludedDocPath(rawEntry) || isExcludedDocPath(rawFile)) {
			continue;
		}

		if (seen.has(rawFile)) {
			continue;
		}
		seen.add(rawFile);

		const slug = rawFile.replace(/\.md$/i, '');
		entries.push({ file: rawFile, title, slug });
	}

	return entries;
}

/**
 * Generates `site/public/llms.txt` and `site/public/llms-full.txt` under `repoRoot`.
 */
function generateLlmsTxt(repoRoot = path.resolve(__dirname, '..')) {
	const pkgPath = path.join(repoRoot, 'package.json');
	const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

	const name = pkg.name || 'wgsl-plus';
	const version = pkg.version || '1.1.0';
	const description =
		pkg.description ||
		'A lightweight WGSL compiler with file linking, C-style preprocessing, and multi-format output for WebGPU shaders.';
	const homepage = pkg.homepage || 'https://jsideris.github.io/wgsl-plus/';
	const canonicalBase = homepage.endsWith('/') ? homepage : `${homepage}/`;
	const canonicalLlmsUrl = `${canonicalBase}llms.txt`;
	const canonicalLlmsFullUrl = `${canonicalBase}llms-full.txt`;
	const repoUrl =
		typeof pkg.repository === 'string'
			? pkg.repository
			: (pkg.repository && pkg.repository.url) || 'https://github.com/JSideris/wgsl-plus';
	const npmUrl = `https://www.npmjs.com/package/${name}`;
	const license = pkg.license || 'MIT';

	const docsDir = path.join(repoRoot, 'docs');
	const structurePath = path.join(docsDir, 'structure.md');
	let docEntries = [];

	if (fs.existsSync(structurePath)) {
		const structureContent = fs.readFileSync(structurePath, 'utf8');
		docEntries = parseStructureMarkdown(structureContent);
	}

	const publicDir = path.join(repoRoot, 'site', 'public');
	fs.mkdirSync(publicDir, { recursive: true });

	const llmsLines = [
		`# ${name}`,
		'',
		`> ${description}`,
		'',
		`- Version: ${version}`,
		`- License: ${license}`,
		`- Homepage: ${homepage}`,
		`- Canonical llms.txt: ${canonicalLlmsUrl}`,
		`- Canonical llms-full.txt: ${canonicalLlmsFullUrl}`,
		`- Repository: ${repoUrl}`,
		`- npm: ${npmUrl}`,
		'',
		'## Site Pages',
		'',
		'- [Homepage](index.html): Project overview, live preprocessing demo, and quick start',
		'- [Documentation](documentation.html#introduction): Full language, linker, CLI, and API documentation',
		'- [Examples & Interactive Playground](showcase.html): Interactive WGSL+ examples and diagnostics',
		'- [Benchmarks](benchmarks.html): Reproducible preprocessing and linking benchmarks',
		'- [Full Documentation Bundle](llms-full.txt): Single-file concatenated documentation for LLM ingestion',
	];

	if (docEntries.length > 0) {
		llmsLines.push('', '## Documentation Sections', '');
		for (const entry of docEntries) {
			llmsLines.push(`- [${entry.title}](documentation.html#${entry.slug})`);
		}
	}

	llmsLines.push(
		'',
		'## External References',
		'',
		`- [GitHub Repository](${repoUrl})`,
		`- [npm Package](${npmUrl})`,
		'',
	);

	const llmsTxt = llmsLines.join('\n');
	const llmsTxtPath = path.join(publicDir, 'llms.txt');
	fs.writeFileSync(llmsTxtPath, llmsTxt, 'utf8');

	const fullSections = [
		`# ${name} — Full Documentation`,
		'',
		`Version: ${version} | License: ${license}`,
		`Homepage: ${homepage}`,
		`Canonical llms.txt: ${canonicalLlmsUrl}`,
		`Canonical llms-full.txt: ${canonicalLlmsFullUrl}`,
		`Repository: ${repoUrl}`,
		`npm: ${npmUrl}`,
		'',
		description,
	];

	let appendedDocs = 0;
	if (docEntries.length > 0) {
		for (const entry of docEntries) {
			if (isExcludedDocPath(entry.file)) {
				continue;
			}
			const docPath = path.resolve(docsDir, entry.file);
			const rel = path.relative(docsDir, docPath).replace(/\\/g, '/');
			if (isExcludedDocPath(rel) || !fs.existsSync(docPath)) {
				continue;
			}
			const content = fs
				.readFileSync(docPath, 'utf8')
				.replace(/\r\n?/g, '\n')
				.trim();
			fullSections.push('', '---', '', `<!-- Source: docs/${rel} -->`, '', content);
			appendedDocs += 1;
		}
	}

	if (appendedDocs === 0) {
		const readmePath = path.join(repoRoot, 'readme.md');
		if (fs.existsSync(readmePath)) {
			const readmeContent = fs
				.readFileSync(readmePath, 'utf8')
				.replace(/\r\n?/g, '\n')
				.trim();
			fullSections.push('', '---', '', '<!-- Source: readme.md -->', '', readmeContent);
		}
	}

	fullSections.push('');
	const llmsFullTxt = fullSections.join('\n');
	const llmsFullTxtPath = path.join(publicDir, 'llms-full.txt');
	fs.writeFileSync(llmsFullTxtPath, llmsFullTxt, 'utf8');

	return {
		llmsTxtPath,
		llmsFullTxtPath,
		docCount: appendedDocs,
	};
}

if (require.main === module) {
	const targetRoot = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
	generateLlmsTxt(targetRoot);
}

module.exports = {
	generateLlmsTxt,
	parseStructureMarkdown,
};
