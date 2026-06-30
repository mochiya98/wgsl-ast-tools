import type { Position, Span } from "./ast.js";
import { isDigit, isIdentPart, isIdentStart } from "./internal/char-class.js";
import { scanNumericLiteral } from "./internal/numeric-literal.js";
import {
  OPERATOR_LEXEMES,
  PUNCTUATION,
  WGSL_KEYWORD_SET,
} from "./internal/syntax.js";

/** Lexical token categories produced by the WGSL lexer. */
export type TokenKind =
  | "eof"
  | "ident"
  | "int"
  | "float"
  | "bool"
  | "keyword"
  | "operator"
  | "punct";

/** A single lexical token from a WGSL source string. */
export interface Token {
  /** Token category, such as `ident`, `int`, `keyword`, or `operator`. */
  kind: TokenKind;
  /** The exact source text for this token. */
  lexeme: string;
  /** Source location range of this token. */
  span: Span;
}

/** Error thrown when the lexer encounters an unexpected character. */
export class LexError extends Error {
  /** Source position where the error occurred. */
  readonly position: Position;
  constructor(message: string, position: Position) {
    super(`${message} at ${position.line}:${position.column}`);
    this.name = "LexError";
    this.position = position;
  }
}

export type TriviaOrCommentKind = "whitespace" | "lineComment" | "blockComment";

export interface TriviaOrCommentSpan {
  kind: TriviaOrCommentKind;
  start: number;
  end: number;
  closed: boolean;
}

export function scanTriviaOrComment(
  source: string,
  index: number,
): TriviaOrCommentSpan | undefined {
  const start = index;
  if (/^[\t\n\r ]$/.test(source[index] ?? "")) {
    while (index < source.length && /[\t\n\r ]/.test(source[index]!)) index++;
    return { kind: "whitespace", start, end: index, closed: true };
  }

  if (source.startsWith("//", index)) {
    const newline = source.indexOf("\n", index + 2);
    return newline === -1
      ? { kind: "lineComment", start, end: source.length, closed: false }
      : { kind: "lineComment", start, end: newline + 1, closed: true };
  }

  if (source.startsWith("/*", index)) {
    let depth = 1;
    index += 2;
    while (index < source.length) {
      if (source.startsWith("/*", index)) {
        depth++;
        index += 2;
      } else if (source.startsWith("*/", index)) {
        depth--;
        index += 2;
        if (depth === 0)
          return { kind: "blockComment", start, end: index, closed: true };
      } else {
        index++;
      }
    }
    return { kind: "blockComment", start, end: source.length, closed: false };
  }

  return undefined;
}

export class Lexer {
  private readonly source: string;
  private index = 0;
  private line = 1;
  private column = 1;

  constructor(source: string) {
    this.source = source;
  }

  tokenize(): Token[] {
    const tokens: Token[] = [];
    while (!this.atEnd()) {
      this.skipTrivia();
      if (this.atEnd()) break;
      tokens.push(this.nextToken());
    }
    const pos = this.position();
    tokens.push({ kind: "eof", lexeme: "", span: { start: pos, end: pos } });
    return tokens;
  }

  private nextToken(): Token {
    const start = this.position();
    const ch = this.peek();

    if (isIdentStart(ch)) {
      const lexeme = this.consumeWhile(isIdentPart);
      const kind: TokenKind =
        lexeme === "true" || lexeme === "false"
          ? "bool"
          : WGSL_KEYWORD_SET.has(lexeme)
            ? "keyword"
            : "ident";
      return this.token(kind, lexeme, start);
    }

    if (isDigit(ch) || (ch === "." && isDigit(this.peek(1)))) {
      return this.number(start);
    }

    for (const op of OPERATOR_LEXEMES) {
      if (this.source.startsWith(op, this.index)) {
        this.advanceBy(op.length);
        return this.token(
          PUNCTUATION.has(op) ? "punct" : "operator",
          op,
          start,
        );
      }
    }

    throw new LexError(`unexpected character ${JSON.stringify(ch)}`, start);
  }

  private number(start: Position): Token {
    const begin = this.index;
    const scan = scanNumericLiteral(this.source, begin);
    if (!scan) throw new LexError("expected numeric literal", start);
    if (!scan.valid) {
      const errorOffset = scan.error?.offset ?? 0;
      throw new LexError(
        scan.error?.message ?? "invalid numeric literal",
        this.positionAt(begin + errorOffset),
      );
    }
    this.advanceTo(begin + scan.length);
    const lexeme = this.source.slice(begin, this.index);
    return this.token(scan.kind, lexeme, start);
  }

  private skipTrivia(): void {
    while (!this.atEnd()) {
      const trivia = scanTriviaOrComment(this.source, this.index);
      if (!trivia) return;
      if (trivia.kind === "blockComment" && !trivia.closed) {
        throw new LexError("unterminated block comment", this.position());
      }
      this.advanceTo(trivia.end);
    }
  }

  private token(kind: TokenKind, lexeme: string, start: Position): Token {
    return { kind, lexeme, span: { start, end: this.position() } };
  }

  private consumeWhile(pred: (ch: string) => boolean): string {
    const begin = this.index;
    while (!this.atEnd() && pred(this.peek())) this.advance();
    return this.source.slice(begin, this.index);
  }

  private position(): Position {
    return { line: this.line, column: this.column, offset: this.index };
  }

  private positionAt(offset: number): Position {
    let line = 1;
    let column = 1;
    for (let i = 0; i < offset; i++) {
      if (this.source[i] === "\n") {
        line++;
        column = 1;
      } else {
        column++;
      }
    }
    return { line, column, offset };
  }

  private peek(offset = 0): string {
    return this.source[this.index + offset] ?? "";
  }

  private advance(): string {
    const ch = this.source[this.index++]!;
    if (ch === "\n") {
      this.line++;
      this.column = 1;
    } else {
      this.column++;
    }
    return ch;
  }

  private advanceBy(n: number): void {
    for (let i = 0; i < n; i++) this.advance();
  }

  private advanceTo(end: number): void {
    while (this.index < end) this.advance();
  }

  private atEnd(): boolean {
    return this.index >= this.source.length;
  }
}

/**
 * Split WGSL source text into lexical tokens.
 *
 * @param source - WGSL source code.
 * @returns An array of tokens, including a final `eof` token.
 * @throws {@link LexError} when an unexpected character is encountered.
 */
export function tokenize(source: string): Token[] {
  return new Lexer(source).tokenize();
}
