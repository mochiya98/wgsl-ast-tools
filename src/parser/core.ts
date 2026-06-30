import type { Module } from "../ast.js";
import { emptyModule } from "../ast.js";
import { MODULE_DECL_LIST_BY_KIND } from "../ast-schema.js";
import type { Token } from "../lexer.js";
import { parseDeclaration } from "./declarations.js";
import { isAtEnd, match } from "./tokens.js";

export interface ParserContext {
  tokens: Token[];
  current: number;
  virtualTokens: Token[];
  previousToken?: Token;
}

export function createParserContext(tokens: readonly Token[]): ParserContext {
  return {
    tokens: tokens.slice(),
    current: 0,
    virtualTokens: [],
  };
}

export function parseTranslationUnit(p: ParserContext): Module {
  const module = emptyModule();
  while (!isAtEnd(p)) {
    while (match(p, ";")) undefined;
    if (isAtEnd(p)) break;
    const decl = parseDeclaration(p);
    module.declarations.push(decl);
    const list = MODULE_DECL_LIST_BY_KIND[decl.kind];
    if (list) module[list].push(decl as never);
  }
  return module;
}
