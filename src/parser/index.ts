import type { BlockStmt, Module } from "../ast.js";
import { tokenize } from "../lexer.js";
import { createParserContext, parseTranslationUnit } from "./core.js";
import { spanFrom } from "./shared.js";
import { isAtEnd, match, previous } from "./tokens.js";
import { parseStatement } from "./statements.js";

/**
 * Parse WGSL source text into an AST module.
 *
 * @param source - WGSL source text.
 * @returns A {@link Module} containing declarations, functions, etc.
 * @throws {@link ParseError} when the source is syntactically invalid.
 */
export function parse(source: string): Module {
  return parseTranslationUnit(createParserContext(tokenize(source)));
}

/** Fragment parser modes accepted by {@link parseFragment}. */
export type ParseFragmentKind = "module" | "statementList";

/** Parse a WGSL module or statement-list fragment without adding virtual source text. */
export function parseFragment(
  source: string,
  options: { kind: "module" },
): Module;
export function parseFragment(
  source: string,
  options: { kind: "statementList" },
): BlockStmt;
export function parseFragment(
  source: string,
  options: { kind: ParseFragmentKind },
): Module | BlockStmt {
  return options.kind === "module"
    ? parse(source)
    : parseStatementListFragment(source);
}

export function parseStatementListFragment(source: string): BlockStmt {
  const p = createParserContext(tokenize(source));
  const statements: BlockStmt["statements"] = [];
  const first = p.tokens.find((token) => token.kind !== "eof");

  while (!isAtEnd(p)) {
    while (match(p, ";")) undefined;
    if (isAtEnd(p)) break;
    statements.push(parseStatement(p));
  }

  const block: BlockStmt = { kind: "BlockStmt", statements };
  if (first) block.span = spanFrom(first, previous(p));
  return block;
}

export { createParserContext } from "./core.js";
export {
  advance,
  expectTemplateClose,
  isTemplateClose,
  peek,
  previous,
} from "./tokens.js";
