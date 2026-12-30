import Token from "./token";
import { wgslBuiltins, wgslKeywords } from "./wgsl-tokens";
import { WgslPlusError } from "../error";
import { SourceOrigin, offsetToLineColumn, resolveOrigin } from "../source-origin";

export interface TokenWithTrivia extends Token {
	leadingWhitespace: string;
	leadingNewlines: number;
}

export interface TokenizedWgslWithTrivia {
	tokens: TokenWithTrivia[];
	trailingWhitespace: string;
}

function countNewlines(whitespace: string): number {
	const matches = whitespace.match(/\r\n|\r|\n/g);
	return matches ? matches.length : 0;
}

export function tokenizeWgslWithTrivia(code: string, origins?: SourceOrigin[]): TokenizedWgslWithTrivia {
	const tokens: TokenWithTrivia[] = [];
	let index = 0;
	let pendingWhitespace = "";

	// Regex patterns (same as your obfuscator)
	const identifierRegex = /^[a-zA-Z_][a-zA-Z0-9_]*/;
	const numberRegex = /^(?:0[xX][0-9a-fA-F]+[uif]?|[0-9]+(\.[0-9]*)?[uif]?|[0-9]*\.[0-9]+[f]?)/;
	const stringRegex = /^"[^"]*"/;
	const operatorRegex = /^(?:<<=|>>=|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<|>>|<=|>=|==|!=|&&|\|\||->|[-+*/%&|^~!<>=(){}[\],;:.@])/;
	const commentRegex = /^\/\/.*|^\/\*[\s\S]*?\*\//;
	const whitespaceRegex = /^\s+/;
	const directiveRegex = /^#(\w+)\s+"([^"]+)"/;
	const attributeRegex = /^@(?:[a-zA-Z_][a-zA-Z0-9_]*)(?:\((?:[^()]+|\([^()]*\))*\))?/;

	const pushToken = (type: string, value: string): void => {
		tokens.push({
			type,
			value,
			leadingWhitespace: pendingWhitespace,
			leadingNewlines: countNewlines(pendingWhitespace),
		});
		pendingWhitespace = "";
	};

	while (index < code.length) {
		const slice = code.slice(index);
		let match: RegExpExecArray | null = null;

		// Handle whitespace
		if ((match = whitespaceRegex.exec(slice))) {
			pendingWhitespace += match[0];
			index += match[0].length;
			continue;
		}

		// Handle comments - preserve these as tokens for the prettifier
		if ((match = commentRegex.exec(slice))) {
			pushToken("comment", match[0]);
			index += match[0].length;
			continue;
		}

		// Match other token types
		if ((match = directiveRegex.exec(slice))) {
			pushToken("directive", match[0]);
		} else if ((match = attributeRegex.exec(slice))) {
			pushToken("attribute", match[0]);
		} else if ((match = stringRegex.exec(slice))) {
			pushToken("string", match[0]);
		} else if ((match = numberRegex.exec(slice))) {
			pushToken("number", match[0]);
		} else if ((match = identifierRegex.exec(slice))) {
			const value = match[0];
			const type = wgslKeywords.has(value) ? "keyword" :
				wgslBuiltins.has(value) ? "builtin" : "identifier";
			pushToken(type, value);
		} else if ((match = operatorRegex.exec(slice))) {
			pushToken("operator", match[0]);
		} else {
			// Handle unexpected characters
			pushToken("unknown", slice[0]);
			const { line, column } = offsetToLineColumn(code, index);
			const location = resolveOrigin(origins, line, column);
			throw new WgslPlusError(`Unexpected character: ${slice[0]}`, location);
		}

		if (match) {
			index += match[0].length;
		}
	}

	return {
		tokens,
		trailingWhitespace: pendingWhitespace,
	};
}

export default function tokenizeWgsl(code: string, origins?: SourceOrigin[]): Token[] {
	return tokenizeWgslWithTrivia(code, origins).tokens.map(({ type, value }) => ({ type, value }));
}
