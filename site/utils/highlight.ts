type TokenKind =
	| 'comment'
	| 'directive'
	| 'attr'
	| 'keyword'
	| 'type'
	| 'string'
	| 'number'
	| 'flag';

const HTML_ESCAPE_MAP: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
};

const WGSL_DIRECTIVES = new Set<string>([
	'include',
	'define',
	'undef',
	'ifdef',
	'ifndef',
	'if',
	'elif',
	'else',
	'endif',
	'binding',
	'entrypoint',
	'pragma',
	'error',
]);

const WGSL_KEYWORDS = new Set<string>([
	'fn',
	'struct',
	'let',
	'var',
	'const',
	'return',
	'if',
	'else',
	'for',
	'while',
	'loop',
	'switch',
	'case',
	'default',
	'break',
	'continue',
	'override',
	'alias',
	'true',
	'false',
	'discard',
	'continuing',
	'enable',
	'diagnostic',
	'requires',
	'const_assert',
	'uniform',
	'storage',
	'workgroup',
	'private',
	'function',
	'read',
	'write',
	'read_write',
	'defined',
]);

const WGSL_TYPES = new Set<string>([
	'f32',
	'f16',
	'i32',
	'u32',
	'bool',
	'vec2',
	'vec3',
	'vec4',
	'vec2f',
	'vec3f',
	'vec4f',
	'vec2i',
	'vec3i',
	'vec4i',
	'vec2u',
	'vec3u',
	'vec4u',
	'vec2h',
	'vec3h',
	'vec4h',
	'mat2x2',
	'mat2x3',
	'mat2x4',
	'mat3x2',
	'mat3x3',
	'mat3x4',
	'mat4x2',
	'mat4x3',
	'mat4x4',
	'mat2x2f',
	'mat2x3f',
	'mat2x4f',
	'mat3x2f',
	'mat3x3f',
	'mat3x4f',
	'mat4x2f',
	'mat4x3f',
	'mat4x4f',
	'mat2x2h',
	'mat2x3h',
	'mat2x4h',
	'mat3x2h',
	'mat3x3h',
	'mat3x4h',
	'mat4x2h',
	'mat4x3h',
	'mat4x4h',
	'array',
	'ptr',
	'atomic',
	'sampler',
	'sampler_comparison',
]);

const TS_JS_KEYWORDS = new Set<string>([
	'import',
	'export',
	'from',
	'default',
	'const',
	'let',
	'var',
	'function',
	'return',
	'interface',
	'type',
	'try',
	'catch',
	'finally',
	'throw',
	'new',
	'if',
	'else',
	'for',
	'while',
	'of',
	'in',
	'as',
	'typeof',
	'instanceof',
	'true',
	'false',
	'undefined',
	'null',
	'async',
	'await',
	'class',
	'extends',
	'readonly',
	'switch',
	'case',
	'break',
	'continue',
]);

const TS_JS_TYPES = new Set<string>([
	'string',
	'number',
	'boolean',
	'void',
	'unknown',
	'never',
	'any',
	'Record',
	'Array',
	'Map',
	'Set',
	'Promise',
	'Error',
	'CompileOptions',
	'CompileResult',
	'OutputFormat',
	'ExportType',
	'AdvancedApi',
	'WgslPlusError',
	'WgslPlusErrorLocation',
]);

const BASH_KEYWORDS = new Set<string>([
	'npm',
	'npx',
	'node',
	'git',
	'wgsl-plus',
	'cd',
	'export',
	'install',
	'run',
	'link',
	'build',
	'test',
	'clone',
]);

const JSON_KEYWORDS = new Set<string>(['true', 'false', 'null']);

export function escapeHtml(text: string): string {
	return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

export function normalizeCodeLanguage(rawLang: string | undefined): string {
	if (!rawLang) {
		return 'plaintext';
	}
	const token = rawLang.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
	switch (token) {
		case 'wgsl':
			return 'wgsl';
		case 'ts':
		case 'typescript':
			return 'ts';
		case 'js':
		case 'javascript':
		case 'mjs':
		case 'cjs':
			return 'js';
		case 'bash':
		case 'sh':
		case 'shell':
		case 'zsh':
			return 'bash';
		case 'json':
			return 'json';
		default:
			return 'plaintext';
	}
}

function wrapToken(kind: TokenKind, raw: string): string {
	return `<span class="tok-${kind}">${escapeHtml(raw)}</span>`;
}

function isAsciiDigit(ch: string): boolean {
	return ch >= '0' && ch <= '9';
}

function isIdentStart(ch: string): boolean {
	return (
		(ch >= 'a' && ch <= 'z') ||
		(ch >= 'A' && ch <= 'Z') ||
		ch === '_'
	);
}

function isIdentPart(ch: string): boolean {
	return isIdentStart(ch) || isAsciiDigit(ch);
}

function isJsIdentStart(ch: string): boolean {
	return isIdentStart(ch) || ch === '$';
}

function isJsIdentPart(ch: string): boolean {
	return isIdentPart(ch) || ch === '$';
}

function isHexDigit(ch: string): boolean {
	return (
		isAsciiDigit(ch) ||
		(ch >= 'a' && ch <= 'f') ||
		(ch >= 'A' && ch <= 'F')
	);
}

function scanQuotedString(
	code: string,
	start: number,
	quote: string,
	allowMultiline: boolean,
	allowEscape: boolean,
): number {
	const len = code.length;
	let i = start + 1;
	while (i < len) {
		const ch = code[i];
		if (allowEscape && ch === '\\' && i + 1 < len) {
			i += 2;
			continue;
		}
		if (ch === quote) {
			return i + 1;
		}
		if (!allowMultiline && (ch === '\n' || ch === '\r')) {
			return i;
		}
		i += 1;
	}
	return len;
}

function scanNumber(code: string, start: number, mode: 'wgsl' | 'js' | 'json'): number {
	const len = code.length;
	let i = start;

	if (mode === 'json' && code[i] === '-') {
		i += 1;
	}

	if (
		mode !== 'json' &&
		code[i] === '0' &&
		i + 1 < len &&
		(code[i + 1] === 'x' || code[i + 1] === 'X')
	) {
		let j = i + 2;
		while (j < len && isHexDigit(code[j])) {
			j += 1;
		}
		if (j > i + 2) {
			if (mode === 'wgsl' && j < len && (code[j] === 'i' || code[j] === 'u')) {
				j += 1;
			} else if (mode === 'js' && j < len && code[j] === 'n') {
				j += 1;
			}
			return j;
		}
	}

	let hasDigits = false;
	while (i < len && isAsciiDigit(code[i])) {
		hasDigits = true;
		i += 1;
	}

	if (i < len && code[i] === '.') {
		const next = i + 1 < len ? code[i + 1] : '';
		if (hasDigits || isAsciiDigit(next)) {
			i += 1;
			while (i < len && isAsciiDigit(code[i])) {
				hasDigits = true;
				i += 1;
			}
		}
	}

	if (!hasDigits) {
		return start;
	}

	if (i < len && (code[i] === 'e' || code[i] === 'E')) {
		let j = i + 1;
		if (j < len && (code[j] === '+' || code[j] === '-')) {
			j += 1;
		}
		const expStart = j;
		while (j < len && isAsciiDigit(code[j])) {
			j += 1;
		}
		if (j > expStart) {
			i = j;
		}
	}

	if (mode === 'wgsl' && i < len) {
		const suffix = code[i];
		if (suffix === 'u' || suffix === 'i' || suffix === 'f' || suffix === 'h') {
			i += 1;
		}
	} else if (mode === 'js' && i < len && code[i] === 'n') {
		i += 1;
	}

	return i;
}

function highlightWgsl(code: string): string {
	const len = code.length;
	let out = '';
	let i = 0;
	let lineStart = true;

	while (i < len) {
		const ch = code[i];
		const next = i + 1 < len ? code[i + 1] : '';

		// Line comment
		if (ch === '/' && next === '/') {
			let j = i + 2;
			while (j < len && code[j] !== '\n' && code[j] !== '\r') {
				j += 1;
			}
			out += wrapToken('comment', code.slice(i, j));
			i = j;
			lineStart = false;
			continue;
		}

		// Depth-tracked nested WGSL block comment
		if (ch === '/' && next === '*') {
			let depth = 1;
			let j = i + 2;
			while (j < len && depth > 0) {
				if (code[j] === '/' && j + 1 < len && code[j + 1] === '*') {
					depth += 1;
					j += 2;
				} else if (code[j] === '*' && j + 1 < len && code[j + 1] === '/') {
					depth -= 1;
					j += 2;
				} else {
					j += 1;
				}
			}
			out += wrapToken('comment', code.slice(i, j));
			i = j;
			lineStart = false;
			continue;
		}

		// Line-leading preprocessor directive (#<name>)
		if (lineStart && ch === '#') {
			let j = i + 1;
			while (j < len && isIdentPart(code[j])) {
				j += 1;
			}
			const name = code.slice(i + 1, j);
			if (WGSL_DIRECTIVES.has(name)) {
				out += wrapToken('directive', code.slice(i, j));
				i = j;
				lineStart = false;
				continue;
			}
		}

		// WGSL attribute (@vertex, @location, etc.)
		if (ch === '@' && i + 1 < len && isIdentStart(code[i + 1])) {
			let j = i + 2;
			while (j < len && isIdentPart(code[j])) {
				j += 1;
			}
			out += wrapToken('attr', code.slice(i, j));
			i = j;
			lineStart = false;
			continue;
		}

		// Double-quoted string literal
		if (ch === '"') {
			const j = scanQuotedString(code, i, '"', false, true);
			out += wrapToken('string', code.slice(i, j));
			i = j;
			lineStart = false;
			continue;
		}

		// Numeric literal
		if (isAsciiDigit(ch) || (ch === '.' && isAsciiDigit(next))) {
			const j = scanNumber(code, i, 'wgsl');
			if (j > i) {
				out += wrapToken('number', code.slice(i, j));
				i = j;
				lineStart = false;
				continue;
			}
		}

		// Identifier / keyword / built-in type
		if (isIdentStart(ch)) {
			let j = i + 1;
			while (j < len && isIdentPart(code[j])) {
				j += 1;
			}
			const word = code.slice(i, j);
			if (WGSL_KEYWORDS.has(word)) {
				out += wrapToken('keyword', word);
			} else if (WGSL_TYPES.has(word) || word.startsWith('texture_')) {
				out += wrapToken('type', word);
			} else {
				out += escapeHtml(word);
			}
			i = j;
			lineStart = false;
			continue;
		}

		// Whitespace / punctuation / operators
		if (ch === '\n' || ch === '\r') {
			lineStart = true;
		} else if (ch !== ' ' && ch !== '\t') {
			lineStart = false;
		}
		out += escapeHtml(ch);
		i += 1;
	}

	return out;
}

function highlightTsJs(code: string): string {
	const len = code.length;
	let out = '';
	let i = 0;

	while (i < len) {
		const ch = code[i];
		const next = i + 1 < len ? code[i + 1] : '';

		// Line comment
		if (ch === '/' && next === '/') {
			let j = i + 2;
			while (j < len && code[j] !== '\n' && code[j] !== '\r') {
				j += 1;
			}
			out += wrapToken('comment', code.slice(i, j));
			i = j;
			continue;
		}

		// Block comment
		if (ch === '/' && next === '*') {
			let j = i + 2;
			while (j < len) {
				if (code[j] === '*' && j + 1 < len && code[j + 1] === '/') {
					j += 2;
					break;
				}
				j += 1;
			}
			out += wrapToken('comment', code.slice(i, j));
			i = j;
			continue;
		}

		// Strings and template literals
		if (ch === '"' || ch === "'" || ch === '`') {
			const j = scanQuotedString(code, i, ch, ch === '`', true);
			out += wrapToken('string', code.slice(i, j));
			i = j;
			continue;
		}

		// Numeric literal
		if (isAsciiDigit(ch) || (ch === '.' && isAsciiDigit(next))) {
			const j = scanNumber(code, i, 'js');
			if (j > i) {
				out += wrapToken('number', code.slice(i, j));
				i = j;
				continue;
			}
		}

		// Identifier / keyword / type
		if (isJsIdentStart(ch)) {
			let j = i + 1;
			while (j < len && isJsIdentPart(code[j])) {
				j += 1;
			}
			const word = code.slice(i, j);
			if (TS_JS_KEYWORDS.has(word)) {
				out += wrapToken('keyword', word);
			} else if (TS_JS_TYPES.has(word)) {
				out += wrapToken('type', word);
			} else {
				out += escapeHtml(word);
			}
			i = j;
			continue;
		}

		out += escapeHtml(ch);
		i += 1;
	}

	return out;
}

function isBashBoundaryChar(ch: string): boolean {
	return (
		ch === ' ' ||
		ch === '\t' ||
		ch === '\n' ||
		ch === '\r' ||
		ch === ';' ||
		ch === '|' ||
		ch === '&' ||
		ch === '('
	);
}

function isBashTokenEndChar(ch: string | undefined): boolean {
	return (
		ch === undefined ||
		ch === ' ' ||
		ch === '\t' ||
		ch === '\n' ||
		ch === '\r' ||
		ch === ';' ||
		ch === '|' ||
		ch === '&' ||
		ch === ')' ||
		ch === '='
	);
}

function highlightBash(code: string): string {
	const len = code.length;
	let out = '';
	let i = 0;
	let atBoundary = true;

	while (i < len) {
		const ch = code[i];

		// Shell comment at line start or preceded by whitespace/boundary
		if (atBoundary && ch === '#') {
			let j = i + 1;
			while (j < len && code[j] !== '\n' && code[j] !== '\r') {
				j += 1;
			}
			out += wrapToken('comment', code.slice(i, j));
			i = j;
			atBoundary = false;
			continue;
		}

		// Strings
		if (ch === '"' || ch === "'") {
			const j = scanQuotedString(code, i, ch, true, ch === '"');
			out += wrapToken('string', code.slice(i, j));
			i = j;
			atBoundary = false;
			continue;
		}

		// Flags (--output, -o, -V, etc.) at boundary
		if (atBoundary && ch === '-') {
			const rest = code.slice(i);
			const flagMatch = rest.match(/^(?:--[A-Za-z0-9-]+|-[A-Za-z])(?=$|[\s=;|&)])/);
			if (flagMatch) {
				out += wrapToken('flag', flagMatch[0]);
				i += flagMatch[0].length;
				atBoundary = false;
				continue;
			}
		}

		// Whole command/subcommand keyword or standalone number at boundary
		if (atBoundary && (isIdentStart(ch) || isAsciiDigit(ch))) {
			let j = i;
			while (
				j < len &&
				(isIdentPart(code[j]) || code[j] === '-' || code[j] === '.')
			) {
				j += 1;
			}
			const after = j < len ? code[j] : undefined;
			const token = code.slice(i, j);
			if (isBashTokenEndChar(after)) {
				if (BASH_KEYWORDS.has(token)) {
					out += wrapToken('keyword', token);
					i = j;
					atBoundary = false;
					continue;
				}
				if (/^\d+(?:\.\d+)?$/.test(token)) {
					out += wrapToken('number', token);
					i = j;
					atBoundary = false;
					continue;
				}
			}
			out += escapeHtml(token);
			i = j;
			atBoundary = false;
			continue;
		}

		out += escapeHtml(ch);
		atBoundary = isBashBoundaryChar(ch);
		i += 1;
	}

	return out;
}

function highlightJson(code: string): string {
	const len = code.length;
	let out = '';
	let i = 0;

	while (i < len) {
		const ch = code[i];
		const next = i + 1 < len ? code[i + 1] : '';

		if (ch === '"') {
			const j = scanQuotedString(code, i, '"', false, true);
			out += wrapToken('string', code.slice(i, j));
			i = j;
			continue;
		}

		if (isAsciiDigit(ch) || (ch === '-' && isAsciiDigit(next))) {
			const j = scanNumber(code, i, 'json');
			if (j > i) {
				out += wrapToken('number', code.slice(i, j));
				i = j;
				continue;
			}
		}

		if (isIdentStart(ch)) {
			let j = i + 1;
			while (j < len && isIdentPart(code[j])) {
				j += 1;
			}
			const word = code.slice(i, j);
			if (JSON_KEYWORDS.has(word)) {
				out += wrapToken('keyword', word);
			} else {
				out += escapeHtml(word);
			}
			i = j;
			continue;
		}

		out += escapeHtml(ch);
		i += 1;
	}

	return out;
}

export function highlightCode(code: string, language?: string): string {
	const lang = normalizeCodeLanguage(language);
	switch (lang) {
		case 'wgsl':
			return highlightWgsl(code);
		case 'ts':
		case 'js':
			return highlightTsJs(code);
		case 'bash':
			return highlightBash(code);
		case 'json':
			return highlightJson(code);
		default:
			return escapeHtml(code);
	}
}
