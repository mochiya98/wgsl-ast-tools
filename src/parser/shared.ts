import type { Expr, Span } from "../ast.js";
import type { Token } from "../lexer.js";

/** Error thrown when the parser encounters an unexpected token. */
export class ParseError extends Error {
  /** The token where parsing failed. */
  readonly token: Token;
  constructor(message: string, token: Token) {
    super(`line ${token.span.start.line}, column ${token.span.start.column}: ${message}`);
    this.name = "ParseError";
    this.token = token;
  }
}

export const TYPE_KEYWORDS = new Set([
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
  "binding_array",
]);

export const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="]);
export const UNARY_OPS = new Set(["!", "-", "~", "*", "&"]);

export type ParsedExpr = Expr & { spanTokenStart?: Token; spanTokenEnd?: Token };

export const PRECEDENCE = new Map<string, number>([
  ["||", 1],
  ["&&", 2],
  ["|", 3],
  ["^", 4],
  ["&", 5],
  ["==", 6],
  ["!=", 6],
  ["<", 7],
  [">", 7],
  ["<=", 7],
  [">=", 7],
  ["<<", 8],
  [">>", 8],
  ["+", 9],
  ["-", 9],
  ["*", 10],
  ["/", 10],
  ["%", 10],
]);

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
