import type { Position, Span } from "./ast.js";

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

const KEYWORDS = new Set([
  "alias",
  "break",
  "case",
  "const",
  "const_assert",
  "continue",
  "continuing",
  "default",
  "diagnostic",
  "discard",
  "else",
  "enable",
  "false",
  "fn",
  "for",
  "if",
  "let",
  "loop",
  "override",
  "return",
  "struct",
  "switch",
  "true",
  "var",
  "while",
  "bitcast",
  "requires",
  "diagnostic",
  "const_assert",
  "bool",
  "f16",
  "f32",
  "f64",
  "i32",
  "i64",
  "u32",
  "u64",
  "vec2",
  "vec3",
  "vec4",
  "mat2x2",
  "mat2x3",
  "mat2x4",
  "mat3x2",
  "mat3x3",
  "mat3x4",
  "mat4x2",
  "mat4x3",
  "mat4x4",
  "array",
  "atomic",
  "ptr",
  "sampler",
  "sampler_comparison",
  "texture_1d",
  "texture_2d",
  "texture_2d_array",
  "texture_3d",
  "texture_cube",
  "texture_cube_array",
  "texture_multisampled_2d",
  "texture_storage_1d",
  "texture_storage_2d",
  "texture_storage_2d_array",
  "texture_storage_3d",
  "texture_depth_2d",
  "texture_depth_2d_array",
  "texture_depth_cube",
  "texture_depth_cube_array",
  "texture_depth_multisampled_2d",
]);

const OPERATORS = [
  ">>=",
  "<<=",
  "->",
  "++",
  "--",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "<<",
  ">>",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "+",
  "-",
  "*",
  "/",
  "%",
  "&",
  "|",
  "^",
  "~",
  "!",
  "=",
  "<",
  ">",
  ".",
  ",",
  ":",
  ";",
  "@",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
];

const PUNCT = new Set(["(", ")", "{", "}", "[", "]", ",", ":", ";", ".", "@"]);

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isHex(ch: string): boolean {
  return /[0-9A-Fa-f]/.test(ch);
}

function isBin(ch: string): boolean {
  return ch === "0" || ch === "1";
}

function isOct(ch: string): boolean {
  return ch >= "0" && ch <= "7";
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
      const kind: TokenKind = lexeme === "true" || lexeme === "false" ? "bool" : KEYWORDS.has(lexeme) ? "keyword" : "ident";
      return this.token(kind, lexeme, start);
    }

    if (isDigit(ch) || (ch === "." && isDigit(this.peek(1)))) {
      return this.number(start);
    }

    for (const op of OPERATORS) {
      if (this.source.startsWith(op, this.index)) {
        this.advanceBy(op.length);
        return this.token(PUNCT.has(op) ? "punct" : "operator", op, start);
      }
    }

    throw new LexError(`unexpected character ${JSON.stringify(ch)}`, start);
  }

  private number(start: Position): Token {
    const begin = this.index;
    let kind: TokenKind = "int";

    if (this.peek() === "0" && (this.peek(1) === "x" || this.peek(1) === "X")) {
      this.advanceBy(2);
      if (!isHex(this.peek())) throw new LexError("expected hexadecimal digit", this.position());
      this.consumeWhile(isHex);
      if (this.peek() === ".") {
        kind = "float";
        this.advance();
        this.consumeWhile(isHex);
      }
      if (this.peek() === "p" || this.peek() === "P") {
        kind = "float";
        this.advance();
        if (this.peek() === "+" || this.peek() === "-") this.advance();
        if (!isDigit(this.peek())) throw new LexError("expected exponent digit", this.position());
        this.consumeWhile(isDigit);
      }
    } else if (this.peek() === "0" && (this.peek(1) === "b" || this.peek(1) === "B")) {
      this.advanceBy(2);
      if (!isBin(this.peek())) throw new LexError("expected binary digit", this.position());
      this.consumeWhile(isBin);
    } else if (this.peek() === "0" && (this.peek(1) === "o" || this.peek(1) === "O")) {
      this.advanceBy(2);
      if (!isOct(this.peek())) throw new LexError("expected octal digit", this.position());
      this.consumeWhile(isOct);
    } else {
      this.consumeWhile(isDigit);
      if (this.peek() === ".") {
        kind = "float";
        this.advance();
        this.consumeWhile(isDigit);
      }
      if (this.peek() === "e" || this.peek() === "E") {
        kind = "float";
        this.advance();
        if (this.peek() === "+" || this.peek() === "-") this.advance();
        if (!isDigit(this.peek())) throw new LexError("expected exponent digit", this.position());
        this.consumeWhile(isDigit);
      }
    }

    const suffix = this.peek();
    if (suffix === "l" && this.peek(1) === "f") {
      kind = "float";
      this.advanceBy(2);
    } else if (suffix === "f" || suffix === "h") {
      kind = "float";
      this.advance();
    } else if (suffix === "l" && (this.peek(1) === "i" || this.peek(1) === "u")) {
      this.advanceBy(2);
    } else if (suffix === "i" || suffix === "u") {
      this.advance();
    }

    const lexeme = this.source.slice(begin, this.index);
    return this.token(kind, lexeme, start);
  }

  private skipTrivia(): void {
    let changed = true;
    while (changed && !this.atEnd()) {
      changed = false;
      while (!this.atEnd() && /[\t\n\r ]/.test(this.peek())) {
        this.advance();
        changed = true;
      }
      if (this.source.startsWith("//", this.index)) {
        while (!this.atEnd() && this.peek() !== "\n") this.advance();
        changed = true;
        continue;
      }
      if (this.source.startsWith("/*", this.index)) {
        this.advanceBy(2);
        let depth = 1;
        while (depth > 0) {
          if (this.atEnd()) throw new LexError("unterminated block comment", this.position());
          if (this.source.startsWith("/*", this.index)) {
            this.advanceBy(2);
            depth++;
          } else if (this.source.startsWith("*/", this.index)) {
            this.advanceBy(2);
            depth--;
          } else {
            this.advance();
          }
        }
        changed = true;
      }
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
