import type { BlockStmt, Expr, IfStmt, Module, Stmt } from "../ast.js";
import { walk } from "../walk.js";

interface IfBranch {
  readonly stmt: IfStmt;
  readonly condition: Expr;
  readonly body: BlockStmt;
}

interface IfChain {
  readonly branches: IfBranch[];
  readonly elseBody: BlockStmt | undefined;
}

interface SimplifiedIfChain {
  readonly branches: IfBranch[];
  readonly elseBody: BlockStmt | undefined;
  readonly changed: boolean;
}

export function simplifyConstantControlFlowModule(ast: Module): number {
  let changed = 0;
  walk(ast, {
    leave(node, ctx) {
      if (ctx.role !== "stmt" || ctx.index === undefined) return;

      if (node.kind === "IfStmt") {
        const replacement = simplifyIfInStatementPosition(node);
        if (replacement) {
          changed++;
          ctx.splice(replacement);
        }
        return;
      }

      if (node.kind === "WhileStmt" && isStaticallyFalse(node.condition)) {
        changed++;
        ctx.splice([]);
      }
    },
  });
  return changed;
}

function simplifyIfInStatementPosition(stmt: IfStmt): Stmt[] | undefined {
  const simplified = simplifyIfChain(flattenIfChain(stmt));
  if (!simplified.changed) return undefined;

  if (simplified.branches.length === 0) {
    return selectedStandaloneBlockStatements(simplified.elseBody);
  }

  return [rebuildIfChain(simplified.branches, simplified.elseBody)];
}

function flattenIfChain(stmt: IfStmt): IfChain {
  const branches: IfBranch[] = [];
  let current: IfStmt | undefined = stmt;
  let elseBody: BlockStmt | undefined;

  while (current) {
    branches.push({
      stmt: current,
      condition: current.condition,
      body: current.body,
    });

    const alternative: BlockStmt | IfStmt | undefined = current.else;
    if (!alternative) break;
    if (alternative.kind === "BlockStmt") {
      elseBody = alternative;
      break;
    }

    current = alternative;
  }

  return { branches, elseBody };
}

function simplifyIfChain(chain: IfChain): SimplifiedIfChain {
  const branches: IfBranch[] = [];
  let elseBody = chain.elseBody;
  let changed = false;

  for (const branch of chain.branches) {
    const value = boolLiteralValue(branch.condition);

    if (value === false) {
      changed = true;
      continue;
    }

    if (value === true) {
      changed = true;
      elseBody = branch.body;
      break;
    }

    branches.push(branch);
  }

  return {
    branches,
    elseBody: normalizedElseBody(elseBody),
    changed,
  };
}

function rebuildIfChain(
  branches: readonly IfBranch[],
  elseBody: BlockStmt | undefined,
): IfStmt {
  let alternative: BlockStmt | IfStmt | undefined =
    normalizedElseBody(elseBody);

  for (let i = branches.length - 1; i >= 0; i--) {
    const branch = branches[i]!;
    const rebuilt: IfStmt = {
      ...branch.stmt,
      condition: branch.condition,
      body: branch.body,
    };

    if (alternative) rebuilt.else = alternative;
    else delete rebuilt.else;

    alternative = rebuilt;
  }

  return alternative as IfStmt;
}

function normalizedElseBody(
  block: BlockStmt | undefined,
): BlockStmt | undefined {
  if (!block || block.statements.length === 0) return undefined;
  return block;
}

function selectedStandaloneBlockStatements(
  block: BlockStmt | undefined,
): Stmt[] {
  if (!block || block.statements.length === 0) return [];
  return shouldPreserveSelectedBlockScope(block) ? [block] : block.statements;
}

function shouldPreserveSelectedBlockScope(block: BlockStmt): boolean {
  for (const stmt of block.statements) {
    if (stmt.kind === "LexicalDecl" || stmt.kind === "VarDecl") return true;
  }
  return false;
}

function boolLiteralValue(expr: Expr): boolean | undefined {
  switch (expr.kind) {
    case "LiteralExpr":
      return expr.literalKind === "bool" ? expr.value === "true" : undefined;
    case "ParenExpr":
      return boolLiteralValue(expr.expr);
    default:
      return undefined;
  }
}

function isStaticallyFalse(expr: Expr): boolean {
  return boolLiteralValue(expr) === false;
}

export function removeEmptyBlockStatementsModule(ast: Module): number {
  let removed = 0;
  walk(ast, {
    leave(node, ctx) {
      if (
        node.kind === "BlockStmt" &&
        ctx.role === "stmt" &&
        ctx.index !== undefined &&
        node.statements.length === 0
      ) {
        removed++;
        ctx.splice([]);
        return;
      }
      if (node.kind === "IfStmt") removed += removeEmptyElseBlock(node);
    },
  });
  return removed;
}

function removeEmptyElseBlock(stmt: IfStmt): number {
  if (stmt.else?.kind === "BlockStmt" && stmt.else.statements.length === 0) {
    delete stmt.else;
    return 1;
  }
  return 0;
}
