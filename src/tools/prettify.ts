import Token from "../tokenization/token";
import { TokenWithTrivia, tokenizeWgslWithTrivia } from "../tokenization/tokenize-wgsl";
import { SourceOrigin, splitLines } from "../source-origin";

const DISQUALIFYING_TYPE_OPERATORS = new Set([
    '&&', '||', '==', '!=', '<=', '>=', '=',
    '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=', '->'
]);

const DISQUALIFYING_TYPE_KEYWORDS = new Set([
    'fn', 'let', 'var', 'const', 'return', 'if', 'else', 'for', 'while', 'loop',
    'switch', 'case', 'default', 'break', 'continue', 'discard', 'struct',
    'type', 'alias', 'enable'
]);

const VALID_POST_IDENTIFIER_GENERIC_TOKENS = new Set([
    '(', ',', ';', ')', '{', '>', '>>', '='
]);

const POSTFIX_INC_DEC_FOLLOWERS = new Set([';', ')', ',', '}']);

// Helper function to check if a token is punctuation
function isPunctuation(token: Token): boolean {
    return token.type === 'operator' && /^[\(\)\{\}\[\],;:.]$/.test(token.value);
}

function isTypeIntroducingContext(
    tokens: TokenWithTrivia[],
    leaderIndex: number,
    typeAngleBracketIndices: Set<number>
): boolean {
    if (leaderIndex <= 0) {
        return false;
    }
    const beforeLeader = tokens[leaderIndex - 1];
    if (beforeLeader.value === ':' || beforeLeader.value === '->') {
        return true;
    }
    if (beforeLeader.value === '<' && typeAngleBracketIndices.has(leaderIndex - 1)) {
        return true;
    }
    if (beforeLeader.value === '=' && leaderIndex >= 3) {
        const keywordToken = tokens[leaderIndex - 3];
        if (keywordToken.type === 'keyword' && (keywordToken.value === 'type' || keywordToken.value === 'alias')) {
            return true;
        }
    }
    return false;
}

function isTypeCloseToken(
    token: Token,
    index: number,
    typeAngleBracketIndices: Set<number>
): boolean {
    return (token.value === '>' || token.value === '>>') && typeAngleBracketIndices.has(index);
}

function findMatchingTypeAngleBrackets(
    tokens: TokenWithTrivia[],
    openIndex: number,
    typeAngleBracketIndices: Set<number>
): number[] | null {
    const prevToken = openIndex > 0 ? tokens[openIndex - 1] : null;
    if (!prevToken) {
        return null;
    }

    const isBuiltinOrKeywordLeader =
        prevToken.type === 'builtin' ||
        (prevToken.type === 'keyword' && (prevToken.value === 'var' || prevToken.value === 'bitcast'));
    const isIdentifierLeader = prevToken.type === 'identifier';

    if (!isBuiltinOrKeywordLeader && !isIdentifierLeader) {
        return null;
    }

    const openStack: number[] = [openIndex];
    const matchedIndices: number[] = [];
    let parenDepth = 0;

    for (let j = openIndex + 1; j < tokens.length; j++) {
        const candidate = tokens[j];

        if (candidate.type === 'comment') {
            continue;
        }

        if (candidate.type === 'operator' && candidate.value === '(') {
            parenDepth++;
            continue;
        }
        if (candidate.type === 'operator' && candidate.value === ')') {
            if (parenDepth === 0) {
                return null;
            }
            parenDepth--;
            continue;
        }

        if (parenDepth > 0) {
            continue;
        }

        if (candidate.type === 'operator') {
            if (candidate.value === ';' || candidate.value === '{' || candidate.value === '}') {
                return null;
            }
            if (DISQUALIFYING_TYPE_OPERATORS.has(candidate.value)) {
                return null;
            }
            if (candidate.value === '<') {
                openStack.push(j);
                continue;
            }
            if (candidate.value === '>') {
                const matchedOpen = openStack.pop();
                if (matchedOpen === undefined || j === matchedOpen + 1) {
                    return null;
                }
                matchedIndices.push(matchedOpen, j);
                if (openStack.length === 0) {
                    if (isIdentifierLeader) {
                        const afterClose = j + 1 < tokens.length ? tokens[j + 1] : null;
                        const hasTypeContext = isTypeIntroducingContext(tokens, openIndex - 1, typeAngleBracketIndices);
                        const hasValidFollower =
                            afterClose === null ||
                            VALID_POST_IDENTIFIER_GENERIC_TOKENS.has(afterClose.value);
                        if (!hasTypeContext && !hasValidFollower) {
                            return null;
                        }
                    }
                    return matchedIndices;
                }
                continue;
            }
            if (candidate.value === '>>' && openStack.length >= 2) {
                const innerOpen = openStack.pop()!;
                const outerOpen = openStack.pop()!;
                if (j === innerOpen + 1) {
                    return null;
                }
                matchedIndices.push(innerOpen, outerOpen, j);
                if (openStack.length === 0) {
                    if (isIdentifierLeader) {
                        const afterClose = j + 1 < tokens.length ? tokens[j + 1] : null;
                        const hasTypeContext = isTypeIntroducingContext(tokens, openIndex - 1, typeAngleBracketIndices);
                        const hasValidFollower =
                            afterClose === null ||
                            VALID_POST_IDENTIFIER_GENERIC_TOKENS.has(afterClose.value);
                        if (!hasTypeContext && !hasValidFollower) {
                            return null;
                        }
                    }
                    return matchedIndices;
                }
                continue;
            }
        } else if (candidate.type === 'keyword' && DISQUALIFYING_TYPE_KEYWORDS.has(candidate.value)) {
            return null;
        }
    }

    return null;
}

// Precompute paired < / > (and combined >>) token indices that belong to type parameter lists
function findTypeAngleBracketIndices(tokens: TokenWithTrivia[]): Set<number> {
    const typeAngleBracketIndices = new Set<number>();

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.type === 'operator' && token.value === '<' && !typeAngleBracketIndices.has(i)) {
            const matchedIndices = findMatchingTypeAngleBrackets(tokens, i, typeAngleBracketIndices);
            if (matchedIndices !== null) {
                for (const index of matchedIndices) {
                    typeAngleBracketIndices.add(index);
                }
            }
        }
    }

    return typeAngleBracketIndices;
}

function isPostfixIncDecAt(tokens: TokenWithTrivia[], opIndex: number): boolean {
    if (opIndex <= 0 || opIndex + 1 >= tokens.length) {
        return false;
    }

    const prev = tokens[opIndex - 1];
    const op1 = tokens[opIndex];
    const op2 = tokens[opIndex + 1];
    const after = opIndex + 2 < tokens.length ? tokens[opIndex + 2] : null;

    if (op1.type !== 'operator' || op2.type !== 'operator') {
        return false;
    }
    if (!((op1.value === '+' && op2.value === '+') || (op1.value === '-' && op2.value === '-'))) {
        return false;
    }
    if (op2.leadingWhitespace !== '') {
        return false;
    }

    const validPrev =
        prev.type === 'identifier' ||
        prev.value === ')' ||
        prev.value === ']';
    if (!validPrev) {
        return false;
    }

    if (after !== null && after.type !== 'comment' && !POSTFIX_INC_DEC_FOLLOWERS.has(after.value)) {
        return false;
    }

    return true;
}

export default function prettify(code: string, origins?: SourceOrigin[]): string {
    const formattedLines: string[] = [];
    let currentLevel = 0; // Indentation level
    let inStructDefinition = false; // Track if inside a struct definition
    let structBraceLevel: number | null = null;
    let inForLoop = false; // Track if inside a for loop header
    let forParenDepth = 0; // Track nested parentheses inside the active for header
    let parenDepth = 0;

    // Tokenize the code with whitespace/newline trivia
    const { tokens } = tokenizeWgslWithTrivia(code, origins);
    if (tokens.length === 0) {
        return '';
    }

    const typeAngleBracketIndices = findTypeAngleBracketIndices(tokens);

    // Preserve leading empty lines before the first token
    const firstLeadingNewlines = tokens[0].leadingNewlines;
    if (firstLeadingNewlines > 0) {
        const leadingParts = splitLines(tokens[0].leadingWhitespace);
        const firstLineIndent = leadingParts[leadingParts.length - 1];
        const leadingBlankLines = firstLineIndent.length === 0
            ? firstLeadingNewlines
            : firstLeadingNewlines - 1;
        for (let b = 0; b < leadingBlankLines; b++) {
            formattedLines.push('');
        }
    }

    // Process tokens and format the code
    let line = '';
    let i = 0;

    while (i < tokens.length) {
        const token = tokens[i];
        const nextToken = i + 1 < tokens.length ? tokens[i + 1] : null;

        // Preserve inter-token blank lines at line boundaries
        if (i > 0 && token.leadingNewlines >= 2) {
            const blankCount = token.leadingNewlines - 1;
            if (line.trim().length === 0) {
                for (let b = 0; b < blankCount; b++) {
                    formattedLines.push('');
                }
            } else if (token.type === 'comment' || token.value === '}' || inStructDefinition) {
                formattedLines.push('    '.repeat(currentLevel) + line.trim());
                line = '';
                for (let b = 0; b < blankCount; b++) {
                    formattedLines.push('');
                }
            }
        }

        // Handle for loop detection
        if (token.type === 'keyword' && token.value === 'for') {
            inForLoop = true;
            forParenDepth = 0;
        } else if (inForLoop) {
            if (token.type === 'operator' && token.value === '(') {
                forParenDepth++;
            } else if (token.type === 'operator' && token.value === ')') {
                if (forParenDepth > 0) {
                    forParenDepth--;
                }
                if (forParenDepth === 0) {
                    inForLoop = false;
                }
            } else if (forParenDepth === 0 && token.type === 'operator' && token.value === '{') {
                inForLoop = false;
            }
        }

        // Track parenthesis depth
        if (token.type === 'operator' && token.value === '(') {
            parenDepth++;
        } else if (token.type === 'operator' && token.value === ')') {
            parenDepth = Math.max(parenDepth - 1, 0);
        }

        // Handle comments separately
        if (token.type === 'comment') {
            const isInline = i > 0 && token.leadingNewlines === 0;

            if (token.value.startsWith('/*')) {
                const lines = splitLines(token.value);
                if (lines.length > 1) {
                    if (line.trim().length > 0) {
                        formattedLines.push('    '.repeat(currentLevel) + line.trim());
                        line = '';
                    }
                    // Add the first line
                    formattedLines.push('    '.repeat(currentLevel) + lines[0].trim());

                    // For remaining lines, normalize indentation
                    for (let j = 1; j < lines.length; j++) {
                        formattedLines.push('    '.repeat(currentLevel) + '   ' + lines[j].trim());
                    }
                } else if (isInline) {
                    if (line.trim().length > 0) {
                        line = line.trimEnd() + ' ' + token.value;
                        if (nextToken && nextToken.leadingNewlines === 0 && !isPunctuation(nextToken)) {
                            line += ' ';
                        }
                    } else if (formattedLines.length > 0) {
                        formattedLines[formattedLines.length - 1] += ' ' + token.value;
                    } else {
                        formattedLines.push('    '.repeat(currentLevel) + token.value);
                    }
                } else {
                    if (line.trim().length > 0) {
                        formattedLines.push('    '.repeat(currentLevel) + line.trim());
                        line = '';
                    }
                    formattedLines.push('    '.repeat(currentLevel) + token.value);
                }
            } else {
                // Single-line // comments
                if (isInline) {
                    if (line.trim().length > 0) {
                        formattedLines.push('    '.repeat(currentLevel) + line.trim() + ' ' + token.value);
                        line = '';
                    } else if (formattedLines.length > 0) {
                        formattedLines[formattedLines.length - 1] += ' ' + token.value;
                    } else {
                        formattedLines.push('    '.repeat(currentLevel) + token.value);
                    }
                } else {
                    if (line.trim().length > 0) {
                        formattedLines.push('    '.repeat(currentLevel) + line.trim());
                        line = '';
                    }
                    formattedLines.push('    '.repeat(currentLevel) + token.value);
                }
            }
            i++;
            continue;
        }

        // Flush any unflushed content before closing brace (e.g. final comma-less struct member)
        if (token.value === '}') {
            if (line.trim().length > 0) {
                formattedLines.push('    '.repeat(currentLevel) + line.trim());
                line = '';
            }
            currentLevel = Math.max(currentLevel - 1, 0);
            formattedLines.push('    '.repeat(currentLevel) + '}');

            // Handle struct or other definition ending with };
            if (nextToken && nextToken.value === ';') {
                formattedLines[formattedLines.length - 1] = formattedLines[formattedLines.length - 1].replace(/}$/, '};');
                i++; // Skip the semicolon
            }

            if (inStructDefinition && structBraceLevel !== null && currentLevel === structBraceLevel) {
                inStructDefinition = false;
                structBraceLevel = null;
            }

            i++;
            continue;
        }

        // Add the token to the current line
        line += token.value;

        // Handle special spacing cases
        if (nextToken) {
            const isTypeOpen = token.value === '<' && typeAngleBracketIndices.has(i);
            const isTypeClose = isTypeCloseToken(token, i, typeAngleBracketIndices);
            const isNextTypeOpen = nextToken.value === '<' && typeAngleBracketIndices.has(i + 1);
            const isNextTypeClose = isTypeCloseToken(nextToken, i + 1, typeAngleBracketIndices);
            const isNextPunctuation = isPunctuation(nextToken);

            // Special case 1: Always add space after comma or semicolon in for loops
            if (token.value === ',' || (token.value === ';' && inForLoop)) {
                line += ' ';
            }
            // Special case 2: Keep postfix ++ and -- attached to their operand and together
            else if (isPostfixIncDecAt(tokens, i + 1) || isPostfixIncDecAt(tokens, i)) {
                // Don't add space
            }
            // Special case 3: No spaces around opening type '<' or before closing type '>'
            else if (isTypeOpen || isNextTypeOpen || isNextTypeClose) {
                // Don't add space
            }
            // Special case 4: Spacing after closing type '>'
            else if (isTypeClose) {
                if (nextToken.value === '{' || (!isNextPunctuation && nextToken.type !== 'comment')) {
                    line += ' ';
                }
            }
            // Special case 5: No space before closing parentheses/brackets/braces
            else if (nextToken.value === ')' || nextToken.value === ']' || nextToken.value === '}') {
                // Don't add space before closing brackets
            }
            // Special case 6: No space before comma or semicolon
            else if (nextToken.value === ',' || nextToken.value === ';') {
                // Don't add space
            }
            // Special case 7: Handle colon in type annotations (position: vec3<f32>)
            else if (token.value === ':' || nextToken.value === ':') {
                if (token.value === ':') {
                    line += ' ';
                }
            }
            // Special case 8: No space after opening parentheses for control structures
            else if ((token.value === 'if' || token.value === 'for' || token.value === 'while') &&
                     nextToken.value === '(') {
                // No space between if/for/while and opening parenthesis
            }
            // General spacing logic
            else {
                const isKeyword = token.type === 'keyword';
                const isIdentifier = token.type === 'identifier' || token.type === 'builtin';
                const isAttribute = token.type === 'attribute';
                const isOperator = token.type === 'operator' && !isPunctuation(token);
                const isNextOperator = nextToken.type === 'operator' && !isNextPunctuation;

                if (
                    ((isKeyword || isIdentifier || isAttribute) &&
                    !(isNextPunctuation && ['(', '['].includes(nextToken.value))) ||
                    // Always add space before {
                    (nextToken.value === '{') ||
                    (token.value === ':' && (nextToken.type === 'identifier' || nextToken.type === 'keyword' || nextToken.type === 'builtin')) ||
                    (token.value === ')' && nextToken.value === '{') ||
                    (isOperator && !isNextOperator) ||
                    (!isOperator && isNextOperator && !isNextTypeOpen)
                ) {
                    line += ' ';
                }
            }
        }

        // Handle line breaks and indentation
        if ((token.value === ';' && !inForLoop) || (inStructDefinition && token.value === ',')) {
            formattedLines.push('    '.repeat(currentLevel) + line.trim());
            line = '';
        } else if (token.value === '{') {
            formattedLines.push('    '.repeat(currentLevel) + line.trim());
            line = '';
            if ((i > 0 && tokens[i - 1].value === 'struct') ||
                (i > 1 && tokens[i - 2].value === 'struct')) {
                inStructDefinition = true;
                structBraceLevel = currentLevel;
            }
            currentLevel++;
        } else if (
            token.type === 'attribute' &&
            currentLevel === 0 &&
            parenDepth === 0 &&
            nextToken &&
            (
                (nextToken.type === 'keyword' && nextToken.value === 'fn') ||
                (nextToken.type === 'attribute' && nextToken.leadingNewlines >= 1)
            )
        ) {
            formattedLines.push('    '.repeat(currentLevel) + line.trim());
            line = '';
        }

        i++;
    }

    // Add any remaining line
    if (line.trim()) {
        formattedLines.push('    '.repeat(currentLevel) + line.trim());
    }

    return formattedLines.join('\n');
}