import type { Module } from "../ast.js";
import { tokenize } from "../lexer.js";
import { Parser } from "./core.js";
import { installParserDeclarationMethods } from "./declarations.js";
import { installParserStatementMethods } from "./statements.js";
import { installParserExpressionMethods } from "./expressions.js";
import { installParserTokenMethods } from "./tokens.js";

installParserDeclarationMethods();
installParserStatementMethods();
installParserExpressionMethods();
installParserTokenMethods();

export { Parser } from "./core.js";
export { ParseError } from "./shared.js";

/**
 * Parse WGSL source text into an AST.
 *
 * @param source - WGSL source code.
 * @returns A {@link Module} containing declarations, functions, etc.
 * @throws {@link ParseError} when the source is syntactically invalid.
 */
export function parse(source: string): Module {
  return new Parser(tokenize(source)).parse();
}
