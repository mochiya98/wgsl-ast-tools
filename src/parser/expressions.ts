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
} from "./shared.js";
import type {} from "./methods.js";

export function installParserExpressionMethods(): void {
  Parser.prototype.expression = function expression(this: Parser, minPrec = 0, stopAtTemplateClose = false): Expr {
    let expr = this.unary();
    while (true) {
      if (stopAtTemplateClose && this.isTemplateClose()) break;
      const op = this.peek().lexeme;
      const prec = PRECEDENCE.get(op);
      if (prec === undefined || prec < minPrec) break;
      const opTok = this.advance();
      const rhs = this.expression(prec + 1, stopAtTemplateClose);
      expr = {
        kind: "BinaryExpr",
        left: expr,
        op: opTok.lexeme,
        right: rhs,
        span: spanFrom((expr as ParsedExpr).spanTokenStart!, (rhs as ParsedExpr).spanTokenEnd!),
      } as Expr;
      (expr as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = ((expr as import("../ast.js").BinaryExpr).left as ParsedExpr).spanTokenStart!;
      (expr as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = (rhs as ParsedExpr).spanTokenEnd!;
    }
    return expr;
  };

  Parser.prototype.unary = function unary(this: Parser): Expr {
    if (UNARY_OPS.has(this.peek().lexeme)) {
      const op = this.advance();
      const operand = this.unary();
      const expr = { kind: "UnaryExpr" as const, op: op.lexeme, operand, span: spanFrom(op, (operand as ParsedExpr).spanTokenEnd!) };
      (expr as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = op;
      (expr as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = (operand as ParsedExpr).spanTokenEnd!;
      return expr as Expr;
    }
    return this.postfix();
  };

  Parser.prototype.postfix = function postfix(this: Parser): Expr {
    let expr = this.primary();
    while (true) {
      if (this.match("[")) {
        const start = (expr as ParsedExpr).spanTokenStart ?? this.previous();
        const index = this.expression();
        this.expect("]");
        const node = { kind: "IndexExpr" as const, expr, index, span: spanFrom(start, this.previous()) };
        (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = start;
        (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = this.previous();
        expr = node as Expr;
      } else if (this.match(".")) {
        const start = (expr as ParsedExpr).spanTokenStart ?? this.previous();
        const member = this.expectIdentifierName("expected member name");
        const node = { kind: "MemberExpr" as const, expr, member: member.lexeme, span: spanFrom(start, member) };
        (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = start;
        (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = member;
        expr = node as Expr;
      } else if (this.match("(")) {
        const start = (expr as ParsedExpr).spanTokenStart ?? this.previous();
        const args: Expr[] = [];
        while (!this.check(")") && !this.isAtEnd()) {
          args.push(this.expression());
          if (!this.match(",")) break;
        }
        this.expect(")");
        const callee = expr;
        let node: Expr;
        if (callee.kind === "IdentExpr" || callee.kind === "MemberExpr") {
          node = { kind: "CallExpr", callee, args, span: spanFrom(start, this.previous()) } as Expr;
        } else {
          throw this.error("expected call target");
        }
        (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = start;
        (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = this.previous();
        expr = node;
      } else {
        break;
      }
    }
    return expr;
  };

  Parser.prototype.primary = function primary(this: Parser): Expr {
    const tok = this.peek();
    if (tok.lexeme === "bitcast") return this.bitcastExpr();
    if (this.match("(")) {
      const start = this.previous();
      const inner = this.expression();
      this.expect(")");
      const node = { kind: "ParenExpr" as const, expr: inner, span: spanFrom(start, this.previous()) };
      (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = start;
      (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = this.previous();
      return node as Expr;
    }
    if (tok.kind === "int" || tok.kind === "float" || tok.kind === "bool") {
      const t = this.advance();
      const litKind = t.kind === "bool" ? "bool" : t.kind === "float" ? "float" : "int";
      const node = { kind: "LiteralExpr" as const, literalKind: litKind, value: t.lexeme, span: spanFrom(t, t) };
      (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = t;
      (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = t;
      return node as Expr;
    }

    if (this.looksLikeConstructor()) {
      const start = this.peek();
      const type = this.typeSpec();
      this.expect("(");
      const args: Expr[] = [];
      while (!this.check(")") && !this.isAtEnd()) {
        args.push(this.expression());
        if (!this.match(",")) break;
      }
      this.expect(")");
      const node = { kind: "ConstructExpr" as const, type, args, span: spanFrom(start, this.previous()) };
      (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = start;
      (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = this.previous();
      return node as Expr;
    }

    if (canBeIdentifierName(tok)) {
      const name = this.advance();
      const node: IdentExpr = { kind: "IdentExpr", name: name.lexeme, span: spanFrom(name, name) };
      (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = name;
      (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = name;
      return node;
    }

    throw this.error("expected expression");
  };

  Parser.prototype.looksLikeConstructor = function looksLikeConstructor(this: Parser): boolean {
    const tok = this.peek();
    if (!canBeTypeName(tok)) return false;
    if (TYPE_KEYWORDS.has(tok.lexeme)) return true;
    return false;
  };

  Parser.prototype.bitcastExpr = function bitcastExpr(this: Parser): Expr {
    const start = this.expect("bitcast");
    this.expect("<");
    const type = this.typeSpec();
    this.expectTemplateClose();
    this.expect("(");
    const expr = this.expression();
    this.expect(")");
    const node = { kind: "BitcastExpr" as const, type, expr, span: spanFrom(start, this.previous()) };
    (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenStart = start;
    (node as Expr & { spanTokenStart?: Token; spanTokenEnd?: Token }).spanTokenEnd = this.previous();
    return node as Expr;
  };
}
