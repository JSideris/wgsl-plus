import { escapeHtml, highlightCode, normalizeCodeLanguage } from './highlight';

export interface MarkdownOptions {
	/** Rewrite relative `.md` links to hash routes (`#slug` / `#slug/anchor`). Defaults to `true`. */
	rewriteMdLinks?: boolean;
}

export interface RewrittenHref {
	href: string;
	external: boolean;
	safe: boolean;
}

const CODE_TOKEN_OPEN = '\uE000C';
const LINK_TOKEN_OPEN = '\uE000L';
const TOKEN_CLOSE = '\uE001';

function stripControlAndWhitespace(value: string): string {
	let out = '';
	for (let i = 0; i < value.length; i += 1) {
		if (value.charCodeAt(i) > 0x20) {
			out += value[i];
		}
	}
	return out;
}

function unescapeBasicHtml(value: string): string {
	return value
		.replace(/&#39;/g, "'")
		.replace(/&quot;/g, '"')
		.replace(/&gt;/g, '>')
		.replace(/&lt;/g, '<')
		.replace(/&amp;/g, '&');
}

export function slugifyHeading(text: string): string {
	const stripped = text
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/`+/g, '')
		.replace(/\*\*|__|~~|\*/g, '')
		.toLowerCase();

	return stripped
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
}

export function rewriteMarkdownHref(
	rawHref: string,
	rewriteMdLinks = true,
): RewrittenHref {
	const trimmed = rawHref.trim();
	if (!trimmed) {
		return { href: '', external: false, safe: false };
	}

	const normalizedScheme = stripControlAndWhitespace(trimmed).toLowerCase();
	if (
		normalizedScheme.startsWith('javascript:') ||
		normalizedScheme.startsWith('data:') ||
		normalizedScheme.startsWith('vbscript:')
	) {
		return { href: '', external: false, safe: false };
	}

	if (/^https?:\/\//i.test(trimmed)) {
		return { href: trimmed, external: true, safe: true };
	}

	if (trimmed.startsWith('#') || /^mailto:/i.test(trimmed)) {
		return { href: trimmed, external: false, safe: true };
	}

	const hashIndex = trimmed.indexOf('#');
	const rawPath = hashIndex === -1 ? trimmed : trimmed.slice(0, hashIndex);
	const hashPart = hashIndex === -1 ? '' : trimmed.slice(hashIndex + 1);

	const slashPath = rawPath.replace(/\\/g, '/');
	const segments = slashPath.split('/');
	for (let i = 0; i < segments.length; i += 1) {
		if (segments[i] === '..') {
			return { href: '', external: false, safe: false };
		}
	}

	const strippedPath = slashPath.replace(/^\.\//, '');
	const lowerPath = strippedPath.toLowerCase();
	if (
		lowerPath === 'roadmap/website-spec.md' ||
		lowerPath.endsWith('website-spec.md')
	) {
		return { href: '', external: false, safe: false };
	}

	if (rewriteMdLinks && /\.md$/i.test(strippedPath)) {
		if (strippedPath.startsWith('/')) {
			return { href: '', external: false, safe: false };
		}
		const slug = strippedPath.replace(/\.md$/i, '');
		const rewritten = hashPart ? `#${slug}/${hashPart}` : `#${slug}`;
		return { href: rewritten, external: false, safe: true };
	}

	return { href: trimmed, external: false, safe: true };
}

function applyEmphasis(escapedText: string): string {
	let out = escapedText;
	// Strikethrough: ~~text~~
	out = out.replace(/~~([^\s~](?:[^~]*[^\s~])?)~~/g, '<del>$1</del>');
	// Bold: **text**
	out = out.replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, '<strong>$1</strong>');
	// Word-boundary bold: __text__
	out = out.replace(
		/(^|[^A-Za-z0-9_])__([^\s_](?:[^_]*[^\s_])?)__(?![A-Za-z0-9_])/g,
		'$1<strong>$2</strong>',
	);
	// Italic: *text*
	out = out.replace(/\*([^\s*](?:[^*]*[^\s*])?)\*/g, '<em>$1</em>');
	// Word-boundary italic: _text_ (preserves snake_case and SCREAMING_SNAKE_CASE)
	out = out.replace(
		/(^|[^A-Za-z0-9_])_([^\s_](?:[^_]*[^\s_])?)_(?![A-Za-z0-9_])/g,
		'$1<em>$2</em>',
	);
	return out;
}

function extractInlineCodeSpans(text: string): {
	masked: string;
	codeTokens: string[];
} {
	const codeTokens: string[] = [];
	let masked = '';
	let i = 0;
	const len = text.length;

	while (i < len) {
		if (text[i] === '`') {
			let tickCount = 0;
			while (i + tickCount < len && text[i + tickCount] === '`') {
				tickCount += 1;
			}

			let search = i + tickCount;
			let closePos = -1;
			while (search < len) {
				if (text[search] === '`') {
					let run = 0;
					while (search + run < len && text[search + run] === '`') {
						run += 1;
					}
					if (run === tickCount) {
						closePos = search;
						break;
					}
					search += run;
				} else {
					search += 1;
				}
			}

			if (closePos !== -1) {
				let inner = text.slice(i + tickCount, closePos);
				if (
					inner.length >= 2 &&
					inner[0] === ' ' &&
					inner[inner.length - 1] === ' ' &&
					/[^ ]/.test(inner)
				) {
					inner = inner.slice(1, inner.length - 1);
				}
				const idx = codeTokens.length;
				codeTokens.push(`<code>${escapeHtml(inner)}</code>`);
				masked += `${CODE_TOKEN_OPEN}${idx}${TOKEN_CLOSE}`;
				i = closePos + tickCount;
				continue;
			}

			masked += text.slice(i, i + tickCount);
			i += tickCount;
			continue;
		}

		masked += text[i];
		i += 1;
	}

	return { masked, codeTokens };
}

function extractLinks(
	escapedText: string,
	rewriteMdLinks: boolean,
): { masked: string; linkTokens: string[] } {
	const linkTokens: string[] = [];
	let masked = '';
	let i = 0;
	const len = escapedText.length;

	while (i < len) {
		if (escapedText[i] === '[') {
			// Find matching closing ']'
			let bracketDepth = 1;
			let j = i + 1;
			while (j < len && bracketDepth > 0) {
				if (escapedText[j] === '[') {
					bracketDepth += 1;
				} else if (escapedText[j] === ']') {
					bracketDepth -= 1;
				}
				if (bracketDepth > 0) {
					j += 1;
				}
			}

			if (bracketDepth === 0 && j + 1 < len && escapedText[j + 1] === '(') {
				let parenDepth = 1;
				let k = j + 2;
				while (k < len && parenDepth > 0) {
					if (escapedText[k] === '(') {
						parenDepth += 1;
					} else if (escapedText[k] === ')') {
						parenDepth -= 1;
					}
					if (parenDepth > 0) {
						k += 1;
					}
				}

				if (parenDepth === 0) {
					const rawLabel = escapedText.slice(i + 1, j);
					const rawHrefEscaped = escapedText.slice(j + 2, k);
					const rawHref = unescapeBasicHtml(rawHrefEscaped);
					const renderedLabel = applyEmphasis(rawLabel);
					const rewritten = rewriteMarkdownHref(rawHref, rewriteMdLinks);

					const idx = linkTokens.length;
					if (!rewritten.safe) {
						linkTokens.push(`<span class="unsafe-link">${renderedLabel}</span>`);
					} else if (rewritten.external) {
						linkTokens.push(
							`<a href="${escapeHtml(rewritten.href)}" target="_blank" rel="noopener noreferrer">${renderedLabel}</a>`,
						);
					} else {
						linkTokens.push(
							`<a href="${escapeHtml(rewritten.href)}">${renderedLabel}</a>`,
						);
					}

					masked += `${LINK_TOKEN_OPEN}${idx}${TOKEN_CLOSE}`;
					i = k + 1;
					continue;
				}
			}
		}

		masked += escapedText[i];
		i += 1;
	}

	return { masked, linkTokens };
}

function renderInline(text: string, rewriteMdLinks: boolean): string {
	const { masked: codeMasked, codeTokens } = extractInlineCodeSpans(text);
	const escaped = escapeHtml(codeMasked);
	const { masked: linkMasked, linkTokens } = extractLinks(escaped, rewriteMdLinks);
	let rendered = applyEmphasis(linkMasked);

	rendered = rendered.replace(/\uE000L(\d+)\uE001/g, (_m, idxStr: string) => {
		return linkTokens[Number(idxStr)] ?? '';
	});
	rendered = rendered.replace(/\uE000C(\d+)\uE001/g, (_m, idxStr: string) => {
		return codeTokens[Number(idxStr)] ?? '';
	});

	return rendered;
}

function splitTableRow(line: string): { cells: string[]; hasPipe: boolean } {
	const trimmed = line.trim();
	const rawCells: string[] = [];
	let current = '';
	let hasPipe = false;
	let i = 0;
	const len = trimmed.length;

	while (i < len) {
		const ch = trimmed[i];

		// Keep backtick spans atomic so '|' inside code spans does not split cells
		if (ch === '`') {
			let tickCount = 0;
			while (i + tickCount < len && trimmed[i + tickCount] === '`') {
				tickCount += 1;
			}
			let search = i + tickCount;
			let closePos = -1;
			while (search < len) {
				if (trimmed[search] === '`') {
					let run = 0;
					while (search + run < len && trimmed[search + run] === '`') {
						run += 1;
					}
					if (run === tickCount) {
						closePos = search;
						break;
					}
					search += run;
				} else {
					search += 1;
				}
			}
			if (closePos !== -1) {
				current += trimmed.slice(i, closePos + tickCount);
				i = closePos + tickCount;
				continue;
			}
			current += trimmed.slice(i, i + tickCount);
			i += tickCount;
			continue;
		}

		// Unescape \|
		if (ch === '\\' && i + 1 < len && trimmed[i + 1] === '|') {
			current += '|';
			i += 2;
			continue;
		}

		if (ch === '|') {
			hasPipe = true;
			rawCells.push(current);
			current = '';
			i += 1;
			continue;
		}

		current += ch;
		i += 1;
	}
	rawCells.push(current);

	// Trim optional leading/trailing empty cells from outer pipes
	let start = 0;
	let end = rawCells.length;
	if (trimmed.startsWith('|') && start < end) {
		start += 1;
	}
	if (trimmed.endsWith('|') && !trimmed.endsWith('\\|') && end > start) {
		end -= 1;
	}

	const cells = rawCells.slice(start, end).map((cell) => cell.trim());
	return { cells, hasPipe };
}

type TableAlign = 'left' | 'center' | 'right' | null;

function parseTableSeparator(line: string): TableAlign[] | null {
	const { cells, hasPipe } = splitTableRow(line);
	if (!hasPipe || cells.length === 0) {
		return null;
	}
	const aligns: TableAlign[] = [];
	for (let i = 0; i < cells.length; i += 1) {
		const cell = cells[i];
		if (!/^:?-{3,}:?$/.test(cell)) {
			return null;
		}
		const left = cell.startsWith(':');
		const right = cell.endsWith(':');
		if (left && right) {
			aligns.push('center');
		} else if (right) {
			aligns.push('right');
		} else if (left) {
			aligns.push('left');
		} else {
			aligns.push(null);
		}
	}
	return aligns;
}

function isHorizontalRule(line: string): boolean {
	return /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line);
}

function matchHeading(line: string): { level: number; text: string } | null {
	const match = line.match(/^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/);
	if (!match) {
		return null;
	}
	return { level: match[1].length, text: match[2].trim() };
}

function matchFenceOpen(line: string): { char: string; len: number; info: string } | null {
	const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
	if (!match) {
		return null;
	}
	const fence = match[1];
	const info = match[2].trim();
	// Backtick fence info string cannot contain backticks
	if (fence[0] === '`' && info.indexOf('`') !== -1) {
		return null;
	}
	return { char: fence[0], len: fence.length, info };
}

function isFenceClose(line: string, char: string, minLen: number): boolean {
	const match = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/);
	if (!match) {
		return false;
	}
	return match[1][0] === char && match[1].length >= minLen;
}

interface ListMarker {
	indent: number;
	type: 'ul' | 'ol';
	start: number;
	content: string;
}

function matchListItem(line: string): ListMarker | null {
	const ulMatch = line.match(/^( *)([-*+])\s+(.*)$/);
	if (ulMatch) {
		return {
			indent: ulMatch[1].length,
			type: 'ul',
			start: 1,
			content: ulMatch[3],
		};
	}
	const olMatch = line.match(/^( *)(\d+)\.\s+(.*)$/);
	if (olMatch) {
		return {
			indent: olMatch[1].length,
			type: 'ol',
			start: Number(olMatch[2]),
			content: olMatch[3],
		};
	}
	return null;
}

function isBlockStart(lines: string[], index: number): boolean {
	const line = lines[index];
	if (!line.trim()) {
		return false;
	}
	if (matchFenceOpen(line)) {
		return true;
	}
	if (matchHeading(line)) {
		return true;
	}
	if (isHorizontalRule(line)) {
		return true;
	}
	if (/^ {0,3}>/.test(line)) {
		return true;
	}
	if (matchListItem(line)) {
		return true;
	}
	if (index + 1 < lines.length) {
		const header = splitTableRow(line);
		if (header.hasPipe && parseTableSeparator(lines[index + 1]) !== null) {
			return true;
		}
	}
	return false;
}

function parseListBlock(
	lines: string[],
	startIndex: number,
	rewriteMdLinks: boolean,
): { html: string; nextIndex: number } {
	const firstMarker = matchListItem(lines[startIndex]);
	if (!firstMarker) {
		return { html: '', nextIndex: startIndex };
	}

	const baseIndent = firstMarker.indent;
	const listType = firstMarker.type;
	const startNum = firstMarker.start;
	const itemsHtml: string[] = [];
	let i = startIndex;

	while (i < lines.length) {
		const marker = matchListItem(lines[i]);
		if (!marker || marker.indent !== baseIndent || marker.type !== listType) {
			break;
		}

		const textParts: string[] = [marker.content];
		const childHtmlParts: string[] = [];
		i += 1;

		while (i < lines.length) {
			const line = lines[i];
			if (!line.trim()) {
				// Look ahead: if next non-blank line is an indented continuation or nested list, keep going
				let look = i + 1;
				while (look < lines.length && !lines[look].trim()) {
					look += 1;
				}
				if (look < lines.length) {
					const nextMarker = matchListItem(lines[look]);
					if (nextMarker && nextMarker.indent > baseIndent) {
						i = look;
						continue;
					}
					if (nextMarker && nextMarker.indent === baseIndent && nextMarker.type === listType) {
						i = look;
						break;
					}
					const leadSpaces = (lines[look].match(/^ */)?.[0] ?? '').length;
					if (leadSpaces > baseIndent) {
						i = look;
						continue;
					}
				}
				break;
			}

			const nestedMarker = matchListItem(line);
			if (nestedMarker) {
				if (nestedMarker.indent > baseIndent) {
					const nested = parseListBlock(lines, i, rewriteMdLinks);
					childHtmlParts.push(nested.html);
					i = nested.nextIndex;
					continue;
				}
				break;
			}

			const leadSpaces = (line.match(/^ */)?.[0] ?? '').length;
			if (leadSpaces > baseIndent) {
				textParts.push(line.trim());
				i += 1;
				continue;
			}

			break;
		}

		const inlineHtml = renderInline(textParts.join(' '), rewriteMdLinks);
		const children = childHtmlParts.join('');
		itemsHtml.push(`<li>${inlineHtml}${children}</li>`);
	}

	const openTag =
		listType === 'ol' && startNum !== 1
			? `<ol start="${startNum}">`
			: `<${listType}>`;
	const html = `${openTag}${itemsHtml.join('')}</${listType}>`;
	return { html, nextIndex: i };
}

interface CalloutInfo {
	className: string;
	title: string;
	bodyLines: string[];
}

function detectCallout(innerLines: string[]): CalloutInfo | null {
	let firstNonEmpty = 0;
	while (firstNonEmpty < innerLines.length && !innerLines[firstNonEmpty].trim()) {
		firstNonEmpty += 1;
	}
	if (firstNonEmpty >= innerLines.length) {
		return null;
	}

	const firstLine = innerLines[firstNonEmpty].trim();
	const ghMatch = firstLine.match(
		/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s+(.*))?$/i,
	);
	if (ghMatch) {
		const kind = ghMatch[1].toUpperCase();
		const remainder = (ghMatch[2] ?? '').trim();
		const bodyLines = innerLines.slice(firstNonEmpty + 1);
		if (remainder) {
			bodyLines.unshift(remainder);
		}
		if (kind === 'WARNING') {
			return { className: 'callout callout-warning', title: 'Warning', bodyLines };
		}
		if (kind === 'CAUTION') {
			return { className: 'callout callout-danger', title: 'Caution', bodyLines };
		}
		const title =
			kind === 'TIP' ? 'Tip' : kind === 'IMPORTANT' ? 'Important' : 'Note';
		return { className: 'callout callout-note', title, bodyLines };
	}

	const boldMatch = firstLine.match(/^\*\*(Note|Warning):\*\*\s*(.*)$/i);
	if (boldMatch) {
		const kind = boldMatch[1].toLowerCase();
		const remainder = (boldMatch[2] ?? '').trim();
		const bodyLines = innerLines.slice(firstNonEmpty + 1);
		if (remainder) {
			bodyLines.unshift(remainder);
		}
		if (kind === 'warning') {
			return { className: 'callout callout-warning', title: 'Warning', bodyLines };
		}
		return { className: 'callout callout-note', title: 'Note', bodyLines };
	}

	return null;
}

function renderBlocks(
	lines: string[],
	rewriteMdLinks: boolean,
	slugCounts: Map<string, number>,
): string {
	const blocks: string[] = [];
	let i = 0;

	while (i < lines.length) {
		const line = lines[i];

		if (!line.trim()) {
			i += 1;
			continue;
		}

		// Fenced code block
		const fence = matchFenceOpen(line);
		if (fence) {
			const codeLines: string[] = [];
			i += 1;
			while (i < lines.length && !isFenceClose(lines[i], fence.char, fence.len)) {
				codeLines.push(lines[i]);
				i += 1;
			}
			if (i < lines.length) {
				i += 1;
			}
			const lang = normalizeCodeLanguage(fence.info);
			const highlighted = highlightCode(codeLines.join('\n'), lang);
			blocks.push(
				`<pre class="code-block" data-lang="${escapeHtml(lang)}"><code class="language-${escapeHtml(lang)}">${highlighted}</code></pre>`,
			);
			continue;
		}

		// Heading
		const heading = matchHeading(line);
		if (heading) {
			const baseSlug = slugifyHeading(heading.text) || 'section';
			const seenCount = (slugCounts.get(baseSlug) ?? 0) + 1;
			slugCounts.set(baseSlug, seenCount);
			const uniqueSlug = seenCount === 1 ? baseSlug : `${baseSlug}-${seenCount}`;
			blocks.push(
				`<h${heading.level} id="${escapeHtml(uniqueSlug)}">${renderInline(heading.text, rewriteMdLinks)}</h${heading.level}>`,
			);
			i += 1;
			continue;
		}

		// Horizontal rule
		if (isHorizontalRule(line)) {
			blocks.push('<hr />');
			i += 1;
			continue;
		}

		// GFM pipe table
		if (i + 1 < lines.length) {
			const headerRow = splitTableRow(line);
			const aligns = headerRow.hasPipe ? parseTableSeparator(lines[i + 1]) : null;
			if (aligns !== null) {
				const headerCells = headerRow.cells.map((cell, colIdx) => {
					const align = aligns[colIdx] ?? null;
					const alignAttr = align ? ` style="text-align:${align}"` : '';
					return `<th${alignAttr}>${renderInline(cell, rewriteMdLinks)}</th>`;
				});
				const bodyRows: string[] = [];
				i += 2;
				while (i < lines.length) {
					const bodyLine = lines[i];
					if (
						!bodyLine.trim() ||
						matchFenceOpen(bodyLine) ||
						matchHeading(bodyLine) ||
						isHorizontalRule(bodyLine) ||
						/^ {0,3}>/.test(bodyLine)
					) {
						break;
					}
					const row = splitTableRow(bodyLine);
					if (!row.hasPipe) {
						break;
					}
					const colCount = Math.max(headerRow.cells.length, row.cells.length);
					const tds: string[] = [];
					for (let c = 0; c < colCount; c += 1) {
						const cellText = row.cells[c] ?? '';
						const align = aligns[c] ?? null;
						const alignAttr = align ? ` style="text-align:${align}"` : '';
						tds.push(`<td${alignAttr}>${renderInline(cellText, rewriteMdLinks)}</td>`);
					}
					bodyRows.push(`<tr>${tds.join('')}</tr>`);
					i += 1;
				}
				const tbody = bodyRows.length > 0 ? `<tbody>${bodyRows.join('')}</tbody>` : '';
				blocks.push(
					`<table><thead><tr>${headerCells.join('')}</tr></thead>${tbody}</table>`,
				);
				continue;
			}
		}

		// Blockquote / Callout
		if (/^ {0,3}>/.test(line)) {
			const innerLines: string[] = [];
			while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
				innerLines.push(lines[i].replace(/^ {0,3}> ?/, ''));
				i += 1;
			}
			const callout = detectCallout(innerLines);
			if (callout) {
				const bodyHtml = renderBlocks(callout.bodyLines, rewriteMdLinks, slugCounts);
				blocks.push(
					`<blockquote class="${callout.className}"><p class="callout-title">${escapeHtml(callout.title)}</p>${bodyHtml}</blockquote>`,
				);
			} else {
				const innerHtml = renderBlocks(innerLines, rewriteMdLinks, slugCounts);
				blocks.push(`<blockquote>${innerHtml}</blockquote>`);
			}
			continue;
		}

		// Unordered / Ordered list
		if (matchListItem(line)) {
			const listResult = parseListBlock(lines, i, rewriteMdLinks);
			blocks.push(listResult.html);
			i = listResult.nextIndex;
			continue;
		}

		// Paragraph
		const paraLines: string[] = [line.trim()];
		i += 1;
		while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) {
			paraLines.push(lines[i].trim());
			i += 1;
		}
		blocks.push(`<p>${renderInline(paraLines.join(' '), rewriteMdLinks)}</p>`);
	}

	return blocks.join('\n');
}

export function renderMarkdown(
	markdown: string,
	options?: MarkdownOptions,
): string {
	const rewriteMdLinks = options?.rewriteMdLinks ?? true;
	const normalized = markdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
	const lines = normalized.split('\n');
	const slugCounts = new Map<string, number>();
	return renderBlocks(lines, rewriteMdLinks, slugCounts);
}
