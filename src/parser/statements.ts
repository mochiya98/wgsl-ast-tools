import type { BlockStmt, Expr, Stmt, SwitchCaseClause } from "../ast.js";
import type { Token } from "../lexer.js";
import type { ParserContext } from "./core.js";
import {
  parseConstAssertDecl,
  parseConstDecl,
  parseLetDecl,
  parseVarDecl,
} from "./declarations.js";
import { parseExpression } from "./expressions.js";
import { parseSeparatedList } from "./lists.js";
import {
  ASSIGN_OPS,
  assignIfDefined,
  spanFrom,
  type ParsedExpr,
} from "./shared.js";
import {
  advance,
  check,
  expect,
  expectSemicolon,
  isAtEnd,
  match,
  peek,
  previous,
} from "./tokens.js";

function parseSwitchSelectorsAfterLeadingDefault(
  p: ParserContext,
): SwitchCaseClause["selectors"] {
  if (!match(p, ",")) return [];
  return parseSeparatedList(p, {
    end: [":", "{"],
    parseItem: () => parseSwitchSelector(p),
  });
}

function parseSwitchSelectors(p: ParserContext): SwitchCaseClause["selectors"] {
  expect(p, "case");
  return parseSeparatedList(p, {
    end: [":", "{"],
    parseItem: () => parseSwitchSelector(p),
  });
}

function parseSwitchSelector(
  p: ParserContext,
): SwitchCaseClause["selectors"][number] {
  if (match(p, "default"))
    return {
      kind: "DefaultSelector",
      span: spanFrom(previous(p), previous(p)),
    };
  const expr = parseExpression(p);
  const selector: SwitchCaseClause["selectors"][number] = {
    kind: "ExprSelector",
    expr,
  };
  if (expr.span) selector.span = expr.span;
  return selector;
}

export function parseBlock(
  p: ParserContext,
): BlockStmt & { spanTokenEnd?: Token } {
  const start = expect(p, "{");
  const statements: Stmt[] = [];
  while (!check(p, "}") && !isAtEnd(p)) {
    const stmt = parseStatement(p);
    statements.push(stmt);
  }
  expect(p, "}");
  const block: BlockStmt & { spanTokenEnd?: Token } = {
    kind: "BlockStmt",
    statements,
    span: spanFrom(start, previous(p)),
  };
  block.spanTokenEnd = previous(p);
  return block;
}

type StmtParser = (p: ParserContext) => Stmt;

const STMT_PARSERS = {
  return: parseReturnStmt,
  if: parseIfStmt,
  for: parseForStmt,
  while: parseWhileStmt,
  loop: parseLoopStmt,
  break: parseBreakStmt,
  continue: parseContinueStmt,
  discard: parseDiscardStmt,
  switch: parseSwitchStmt,
  var: (p) => parseVarDecl(p, [], true),
  let: (p) => parseLetDecl(p, true),
  const: (p) => parseConstDecl(p, true),
  const_assert: parseConstAssertDecl,
  "{": parseBlock,
} satisfies Record<string, StmtParser>;

export function parseStatement(p: ParserContext): Stmt {
  const parser = STMT_PARSERS[peek(p).lexeme as keyof typeof STMT_PARSERS];
  return parser ? parser(p) : parseExprOrAssignStmt(p);
}

export function parseReturnStmt(p: ParserContext): Stmt {
  const start = expect(p, "return");
  let value: Expr | undefined;
  if (!check(p, ";") && !check(p, "}") && !isAtEnd(p))
    value = parseExpression(p);
  expectSemicolon(p);
  const node = {
    kind: "ReturnStmt" as const,
    span: spanFrom(start, previous(p)),
  };
  assignIfDefined(node, "value", value);
  return node as Stmt;
}

export function parseIfStmt(p: ParserContext): Stmt {
  const start = expect(p, "if");
  const condition = parseExpression(p);
  const body = parseBlock(p);
  let elseStmt: BlockStmt | import("../ast.js").IfStmt | undefined;
  if (match(p, "else"))
    elseStmt = check(p, "if")
      ? (parseIfStmt(p) as import("../ast.js").IfStmt)
      : parseBlock(p);
  const node = {
    kind: "IfStmt" as const,
    condition,
    body,
    span: spanFrom(start, previous(p)),
  };
  assignIfDefined(node, "else", elseStmt);
  return node as Stmt;
}

export function parseForStmt(p: ParserContext): Stmt {
  const start = expect(p, "for");
  expect(p, "(");
  let init: Stmt | undefined;
  if (!check(p, ";")) init = parseForHeaderStatement(p);
  expect(p, ";");
  let condition: Expr | undefined;
  if (!check(p, ";")) condition = parseExpression(p);
  expect(p, ";");
  let update: Stmt | undefined;
  if (!check(p, ")")) update = parseForHeaderStatement(p);
  expect(p, ")");
  const body = parseBlock(p);
  const node = {
    kind: "ForStmt" as const,
    body,
    span: spanFrom(start, previous(p)),
  };
  assignIfDefined(node, "init", init);
  assignIfDefined(node, "condition", condition);
  assignIfDefined(node, "update", update);
  return node as Stmt;
}

const FOR_HEADER_STMT_PARSERS = {
  var: (p: ParserContext) => parseVarDecl(p, [], false),
  let: (p: ParserContext) => parseLetDecl(p, false),
  const: (p: ParserContext) => parseConstDecl(p, false),
} satisfies Record<string, StmtParser>;

export function parseForHeaderStatement(p: ParserContext): Stmt {
  const parser =
    FOR_HEADER_STMT_PARSERS[
      peek(p).lexeme as keyof typeof FOR_HEADER_STMT_PARSERS
    ];
  return parser ? parser(p) : parseExprOrAssignStmt(p, false);
}

export function parseWhileStmt(p: ParserContext): Stmt {
  const start = expect(p, "while");
  const condition = parseExpression(p);
  const body = parseBlock(p);
  return {
    kind: "WhileStmt",
    condition,
    body,
    span: spanFrom(start, previous(p)),
  };
}

export function parseLoopStmt(p: ParserContext): Stmt {
  const start = expect(p, "loop");
  expect(p, "{");
  const bodyStatements: Stmt[] = [];
  while (!check(p, "}") && !check(p, "continuing") && !isAtEnd(p))
    bodyStatements.push(parseStatement(p));
  const body: BlockStmt = {
    kind: "BlockStmt",
    statements: bodyStatements,
    span: spanFrom(start, previous(p)),
  };
  let continuing: BlockStmt | undefined;
  if (match(p, "continuing")) continuing = parseBlock(p);
  expect(p, "}");
  const node = {
    kind: "LoopStmt" as const,
    body,
    span: spanFrom(start, previous(p)),
  };
  assignIfDefined(node, "continuing", continuing);
  return node as Stmt;
}

export function parseBreakStmt(p: ParserContext): Stmt {
  const start = expect(p, "break");
  if (match(p, "if")) {
    const condition = parseExpression(p);
    expectSemicolon(p);
    return {
      kind: "BreakIfStmt",
      condition,
      span: spanFrom(start, previous(p)),
    };
  }
  expectSemicolon(p);
  return { kind: "BreakStmt", span: spanFrom(start, previous(p)) };
}

export function parseContinueStmt(p: ParserContext): Stmt {
  const start = expect(p, "continue");
  expectSemicolon(p);
  return { kind: "ContinueStmt", span: spanFrom(start, previous(p)) };
}

export function parseDiscardStmt(p: ParserContext): Stmt {
  const start = expect(p, "discard");
  expectSemicolon(p);
  return { kind: "DiscardStmt", span: spanFrom(start, previous(p)) };
}

export function parseSwitchStmt(p: ParserContext): Stmt {
  const start = expect(p, "switch");
  const selector = parseExpression(p);
  expect(p, "{");
  const cases: SwitchCaseClause[] = [];
  while (!check(p, "}") && !isAtEnd(p)) cases.push(parseSwitchCase(p));
  expect(p, "}");
  return {
    kind: "SwitchStmt",
    selector,
    cases,
    span: spanFrom(start, previous(p)),
  };
}

export function parseSwitchCase(p: ParserContext): SwitchCaseClause {
  const start = peek(p);
  const selectors = match(p, "default")
    ? [
        {
          kind: "DefaultSelector" as const,
          span: spanFrom(previous(p), previous(p)),
        },
        ...parseSwitchSelectorsAfterLeadingDefault(p),
      ]
    : parseSwitchSelectors(p);

  // Naga accepts both `case 1: { ... }` and the WGSL grammar form
  // `case 1 { ... }`; default clauses follow the same rule.
  match(p, ":");
  let body: BlockStmt;
  if (check(p, "{")) {
    body = parseBlock(p);
  } else {
    const statements: Stmt[] = [];
    while (
      !check(p, "case") &&
      !check(p, "default") &&
      !check(p, "}") &&
      !isAtEnd(p)
    )
      statements.push(parseStatement(p));
    body = {
      kind: "BlockStmt",
      statements,
      span: spanFrom(start, previous(p)),
    };
  }
  return {
    kind: "SwitchCaseClause",
    selectors,
    body,
    span: spanFrom(start, previous(p)),
  };
}

export function parseExprOrAssignStmt(
  p: ParserContext,
  requireSemicolon = true,
): Stmt {
  const expr = parseExpression(p);
  if (
    ASSIGN_OPS.has(peek(p).lexeme) ||
    peek(p).lexeme === "++" ||
    peek(p).lexeme === "--"
  ) {
    const op = advance(p).lexeme;
    let right: Expr | undefined;
    if (op !== "++" && op !== "--") right = parseExpression(p);
    if (requireSemicolon) expectSemicolon(p);
    const node = {
      kind: "AssignStmt" as const,
      left: expr,
      op,
      span: spanFrom((expr as ParsedExpr).spanTokenStart!, previous(p)),
    };
    assignIfDefined(node, "right", right);
    return node as Stmt;
  }
  if (requireSemicolon) expectSemicolon(p);
  return {
    kind: "ExprStmt",
    expr,
    span: spanFrom((expr as ParsedExpr).spanTokenStart!, previous(p)),
  } as Stmt;
}
