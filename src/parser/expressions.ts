import type { Expr, IdentExpr } from "../ast.js";
import type { Token } from "../lexer.js";
import type { ParserContext } from "./core.js";
import { parseTypeSpec } from "./declarations.js";
import { parseSeparatedList } from "./lists.js";
import {
  PRECEDENCE,
  TYPE_KEYWORDS,
  UNARY_OPS,
  canBeIdentifierName,
  canBeTypeName,
  spanFrom,
  type ParsedExpr,
} from "./shared.js";
import {
  advance,
  error,
  expect,
  expectIdentifierName,
  expectTemplateClose,
  isTemplateClose,
  match,
  peek,
  previous,
} from "./tokens.js";

function withTokenSpan<T extends Expr>(
  node: T,
  start: Token,
  end: Token,
): T & ParsedExpr {
  return Object.assign(node, {
    span: spanFrom(start, end),
    spanTokenStart: start,
    spanTokenEnd: end,
  }) as T & ParsedExpr;
}

function exprStart(expr: Expr): Token {
  const start = (expr as ParsedExpr).spanTokenStart;
  if (!start)
    throw new Error(`expression is missing token span start: ${expr.kind}`);
  return start;
}

function exprEnd(expr: Expr): Token {
  const end = (expr as ParsedExpr).spanTokenEnd;
  if (!end)
    throw new Error(`expression is missing token span end: ${expr.kind}`);
  return end;
}

export function parseExpression(
  p: ParserContext,
  minPrec = 0,
  stopAtTemplateClose = false,
): Expr {
  let expr = parseUnary(p);
  while (true) {
    if (stopAtTemplateClose && isTemplateClose(p)) break;
    const op = peek(p).lexeme;
    const prec = PRECEDENCE.get(op);
    if (prec === undefined || prec < minPrec) break;
    const opTok = advance(p);
    const rhs = parseExpression(p, prec + 1, stopAtTemplateClose);
    expr = withTokenSpan(
      {
        kind: "BinaryExpr",
        left: expr,
        op: opTok.lexeme,
        right: rhs,
      },
      exprStart(expr),
      exprEnd(rhs),
    );
  }
  return expr;
}

export function parseUnary(p: ParserContext): Expr {
  if (UNARY_OPS.has(peek(p).lexeme)) {
    const op = advance(p);
    const operand = parseUnary(p);
    return withTokenSpan(
      { kind: "UnaryExpr", op: op.lexeme, operand },
      op,
      exprEnd(operand),
    );
  }
  return parsePostfix(p);
}

export function parsePostfix(p: ParserContext): Expr {
  let expr = parsePrimary(p);
  while (true) {
    if (match(p, "[")) {
      const start = exprStart(expr);
      const index = parseExpression(p);
      expect(p, "]");
      expr = withTokenSpan(
        { kind: "IndexExpr", expr, index },
        start,
        previous(p),
      );
    } else if (match(p, ".")) {
      const start = exprStart(expr);
      const member = expectIdentifierName(p, "expected member name");
      expr = withTokenSpan(
        { kind: "MemberExpr", expr, member: member.lexeme },
        start,
        member,
      );
    } else if (match(p, "(")) {
      const start = exprStart(expr);
      const args = parseSeparatedList(p, {
        end: ")",
        parseItem: () => parseExpression(p),
      });
      expect(p, ")");
      const callee = expr;
      if (callee.kind !== "IdentExpr" && callee.kind !== "MemberExpr") {
        throw error(p, "expected call target");
      }
      expr = withTokenSpan(
        { kind: "CallExpr", callee, args },
        start,
        previous(p),
      );
    } else {
      break;
    }
  }
  return expr;
}

export function parsePrimary(p: ParserContext): Expr {
  const tok = peek(p);
  if (tok.lexeme === "bitcast") return parseBitcastExpr(p);
  if (match(p, "(")) {
    const start = previous(p);
    const inner = parseExpression(p);
    expect(p, ")");
    return withTokenSpan(
      { kind: "ParenExpr", expr: inner },
      start,
      previous(p),
    );
  }
  if (tok.kind === "int" || tok.kind === "float" || tok.kind === "bool") {
    const t = advance(p);
    const litKind =
      t.kind === "bool" ? "bool" : t.kind === "float" ? "float" : "int";
    return withTokenSpan(
      { kind: "LiteralExpr", literalKind: litKind, value: t.lexeme },
      t,
      t,
    );
  }

  if (looksLikeConstructor(p)) {
    const start = peek(p);
    const type = parseTypeSpec(p);
    expect(p, "(");
    const args = parseSeparatedList(p, {
      end: ")",
      parseItem: () => parseExpression(p),
    });
    expect(p, ")");
    return withTokenSpan(
      { kind: "ConstructExpr", type, args },
      start,
      previous(p),
    );
  }

  if (canBeIdentifierName(tok)) {
    const name = advance(p);
    const node: IdentExpr = {
      kind: "IdentExpr",
      name: name.lexeme,
      span: spanFrom(name, name),
    };
    return withTokenSpan(node, name, name);
  }

  throw error(p, "expected expression");
}

export function looksLikeConstructor(p: ParserContext): boolean {
  const tok = peek(p);
  if (!canBeTypeName(tok)) return false;
  if (TYPE_KEYWORDS.has(tok.lexeme)) return true;
  return false;
}

export function parseBitcastExpr(p: ParserContext): Expr {
  const start = expect(p, "bitcast");
  expect(p, "<");
  const type = parseTypeSpec(p);
  expectTemplateClose(p);
  expect(p, "(");
  const expr = parseExpression(p);
  expect(p, ")");
  return withTokenSpan({ kind: "BitcastExpr", type, expr }, start, previous(p));
}
