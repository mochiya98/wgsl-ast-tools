import type {
  AliasDecl,
  Attribute,
  BindingArrayType,
  BlockStmt,
  ConstAssertDecl,
  LexicalDecl,
  Decl,
  Expr,
  FunctionDecl,
  IdentExpr,
  Parameter,
  Stmt,
  StructDecl,
  StructMember,
  SwitchCaseClause,
  TypeNode,
  VarDecl,
} from "../ast.js";
import type { Token } from "../lexer.js";
import { Parser } from "./core.js";
import {
  ASSIGN_OPS,
  PRECEDENCE,
  TYPE_KEYWORDS,
  UNARY_OPS,
  canBeIdentifierName,
  canBeName,
  canBeTypeName,
  spanFrom,
  type ParsedExpr,
  ParseError,
} from "./shared.js";
import type {} from "./methods.js";

export function installParserTokenMethods(): void {
  Parser.prototype.expectSemicolon = function expectSemicolon(this: Parser): void {
    if (!this.match(";")) throw this.error("expected ';'");
  };

  Parser.prototype.expectName = function expectName(this: Parser, message: string): Token {
    if (!canBeName(this.peek())) throw this.error(message);
    return this.advance();
  };

  Parser.prototype.expectIdentifierName = function expectIdentifierName(this: Parser, message: string): Token {
    if (!canBeIdentifierName(this.peek())) throw this.error(message);
    return this.advance();
  };

  Parser.prototype.expect = function expect(this: Parser, lexeme: string): Token {
    if (this.match(lexeme)) return this.previous();
    throw this.error(`expected '${lexeme}'`);
  };

  Parser.prototype.expectTemplateClose = function expectTemplateClose(this: Parser): Token {
    const tok = this.peek();
    if (tok.lexeme === ">") return this.advance();
    if (this.splitTemplateCloseToken()) return this.advance();
    throw this.error("expected '>'");
  };

  Parser.prototype.splitTemplateCloseToken = function splitTemplateCloseToken(this: Parser): boolean {
    const tok = this.peek();
    const split = (left: string, right: string): void => {
      const mid = { ...tok.span.start, column: tok.span.start.column + left.length, offset: tok.span.start.offset + left.length };
      const first: Token = { ...tok, kind: "operator", lexeme: left, span: { start: tok.span.start, end: mid } };
      const second: Token = { ...tok, kind: "operator", lexeme: right, span: { start: mid, end: tok.span.end } };
      this.tokens.splice(this.current, 1, first, second);
    };

    if (tok.lexeme === ">>") {
      split(">", ">");
      return true;
    }
    if (tok.lexeme === ">=") {
      split(">", "=");
      return true;
    }
    if (tok.lexeme === ">>=") {
      split(">", ">=");
      return true;
    }
    return false;
  };

  Parser.prototype.isTemplateClose = function isTemplateClose(this: Parser): boolean {
    const lx = this.peek().lexeme;
    return lx === ">" || lx === ">>" || lx === ">=" || lx === ">>=";
  };

  Parser.prototype.match = function match(this: Parser, lexeme: string): boolean {
    if (!this.check(lexeme)) return false;
    this.advance();
    return true;
  };

  Parser.prototype.check = function check(this: Parser, lexeme: string): boolean {
    return !this.isAtEnd() && this.peek().lexeme === lexeme;
  };

  Parser.prototype.advance = function advance(this: Parser): Token {
    if (!this.isAtEnd()) this.current++;
    return this.previous();
  };

  Parser.prototype.isAtEnd = function isAtEnd(this: Parser): boolean {
    return this.peek().kind === "eof";
  };

  Parser.prototype.peek = function peek(this: Parser, offset = 0): Token {
    return this.tokens[this.current + offset] ?? this.tokens[this.tokens.length - 1]!;
  };

  Parser.prototype.previous = function previous(this: Parser): Token {
    return this.tokens[this.current - 1] ?? this.tokens[0]!;
  };

  Parser.prototype.error = function error(this: Parser, message: string): ParseError {
    return new ParseError(message, this.peek());
  };
}
