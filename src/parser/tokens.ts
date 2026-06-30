import type { Position } from "../ast.js";
import type { Token } from "../lexer.js";
import { TEMPLATE_CLOSE_LEXEMES } from "../internal/syntax.js";
import type { ParserContext } from "./core.js";
import { canBeIdentifierName, canBeName, ParseError } from "./shared.js";

const TEMPLATE_CLOSE_SPLITS: Record<string, readonly string[]> = {
  ">>": [">", ">"],
  ">=": [">", "="],
  ">>=": [">", ">="],
};

export function expectSemicolon(p: ParserContext): void {
  if (!match(p, ";")) throw error(p, "expected ';'");
}

export function expectName(p: ParserContext, message: string): Token {
  if (!canBeName(peek(p))) throw error(p, message);
  return advance(p);
}

export function expectIdentifierName(p: ParserContext, message: string): Token {
  if (!canBeIdentifierName(peek(p))) throw error(p, message);
  return advance(p);
}

export function expect(p: ParserContext, lexeme: string): Token {
  if (match(p, lexeme)) return previous(p);
  throw error(p, `expected '${lexeme}'`);
}

export function expectTemplateClose(p: ParserContext): Token {
  const tok = peek(p);
  if (tok.lexeme === ">") return advance(p);

  const split = TEMPLATE_CLOSE_SPLITS[tok.lexeme];
  if (!split) throw error(p, "expected '>'");

  if (p.virtualTokens[0] === tok) p.virtualTokens.shift();
  else p.current++;
  const splitTokens = splitLexemes(tok, split);
  const first = splitTokens[0]!;
  p.previousToken = first;
  p.virtualTokens.unshift(...splitTokens.slice(1));
  return first;
}

export function isTemplateClose(p: ParserContext): boolean {
  return TEMPLATE_CLOSE_LEXEMES.has(peek(p).lexeme);
}

export function match(p: ParserContext, lexeme: string): boolean {
  if (!check(p, lexeme)) return false;
  advance(p);
  return true;
}

export function check(p: ParserContext, lexeme: string): boolean {
  return !isAtEnd(p) && peek(p).lexeme === lexeme;
}

export function advance(p: ParserContext): Token {
  if (p.virtualTokens.length > 0) {
    const token = p.virtualTokens.shift()!;
    p.previousToken = token;
    return token;
  }
  if (!isAtEnd(p)) p.current++;
  const token = p.tokens[p.current - 1] ?? p.tokens[0]!;
  p.previousToken = token;
  return token;
}

export function isAtEnd(p: ParserContext): boolean {
  return peek(p).kind === "eof";
}

export function peek(p: ParserContext, offset = 0): Token {
  if (offset < p.virtualTokens.length) return p.virtualTokens[offset]!;
  return (
    p.tokens[p.current + offset - p.virtualTokens.length] ??
    p.tokens[p.tokens.length - 1]!
  );
}

export function previous(p: ParserContext): Token {
  return p.previousToken ?? p.tokens[0]!;
}

export function error(p: ParserContext, message: string): ParseError {
  return new ParseError(message, peek(p));
}

function splitLexemes(token: Token, lexemes: readonly string[]): Token[] {
  let start = token.span.start;
  return lexemes.map((lexeme) => {
    const end = advancePosition(start, lexeme);
    const split: Token = {
      ...token,
      kind:
        lexeme.length === 1 && "(){}[],;.@:".includes(lexeme)
          ? "punct"
          : "operator",
      lexeme,
      span: { start, end },
    };
    start = end;
    return split;
  });
}

function advancePosition(position: Position, text: string): Position {
  return {
    ...position,
    column: position.column + text.length,
    offset: position.offset + text.length,
  };
}
