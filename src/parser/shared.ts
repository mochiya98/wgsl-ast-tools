import type { Expr, Span } from "../ast.js";
import type { Token } from "../lexer.js";
import {
  ASSIGNMENT_OPERATORS,
  BINARY_PRECEDENCE,
  TYPE_KEYWORD_SET,
  UNARY_OPERATORS,
} from "../internal/syntax.js";

/** Error thrown when the parser encounters an unexpected token. */
export class ParseError extends Error {
  /** The token where parsing failed. */
  readonly token: Token;
  constructor(message: string, token: Token) {
    super(
      `line ${token.span.start.line}, column ${token.span.start.column}: ${message}`,
    );
    this.name = "ParseError";
    this.token = token;
  }
}

export const TYPE_KEYWORDS = TYPE_KEYWORD_SET;
export const ASSIGN_OPS = ASSIGNMENT_OPERATORS;
export const UNARY_OPS = UNARY_OPERATORS;
export const PRECEDENCE = BINARY_PRECEDENCE;

export type ParsedExpr = Expr & {
  spanTokenStart?: Token;
  spanTokenEnd?: Token;
};

export function spanFrom(start: Token, end: Token): Span {
  return { start: start.span.start, end: end.span.end };
}

export function canBeName(t: Token): boolean {
  return t.kind === "ident" || t.kind === "keyword";
}

export function canBeIdentifierName(t: Token): boolean {
  return t.kind === "ident";
}

export function canBeTypeName(t: Token): boolean {
  return t.kind === "ident" || TYPE_KEYWORDS.has(t.lexeme);
}

export function assignIfDefined<T extends object, K extends string, V>(
  target: T,
  key: K,
  value: V | undefined,
): T & Partial<Record<K, V>> {
  if (value !== undefined) Object.assign(target, { [key]: value });
  return target as T & Partial<Record<K, V>>;
}
