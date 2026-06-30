import type { Expr, Module, Stmt, TypeNode } from "../ast.js";
import type { AstChildSpec } from "../ast-schema.js";
import {
  normalizeNumericLiteral,
  parseIntegerLiteralValue,
  scanNumericLiteral,
} from "../internal/numeric-literal.js";
import {
  createScopedWalkVisitor,
  ScopedBindings,
  type ScopeReason,
} from "../scoped-walk.js";
import {
  deriveExpressionContext,
  type SemanticExpressionContext,
} from "../semantic-walk.js";
import { isExprNode, walk, type WalkEdgeContext } from "../walk.js";

type ConstBindingState =
  | { kind: "constant"; value: ConstValue }
  | { kind: "shadowed" };

class ConstScope extends ScopedBindings<ConstBindingState> {
  child(): ConstScope {
    return new ConstScope(this);
  }

  setConstant(name: string, value: ConstValue): void {
    this.set(name, { kind: "constant", value });
  }

  shadow(name: string): void {
    this.set(name, { kind: "shadowed" });
  }
}

type ConstBinding = Extract<ConstBindingState, { kind: "constant" }>;

class ResolvingConstScope extends ConstScope {
  constructor(
    parent: ConstScope,
    private readonly resolveBinding: (name: string) => ConstBinding | undefined,
  ) {
    super(parent);
  }

  override lookup(name: string): ConstBindingState | undefined {
    return this.resolveBinding(name);
  }
}
type BoolValue = { kind: "bool"; value: boolean };
type IntValue = { kind: "int"; value: bigint; suffix: string };
type ConstValue = BoolValue | IntValue;
type FoldableExpr = Extract<
  Expr,
  {
    kind:
      | "IdentExpr"
      | "LiteralExpr"
      | "ParenExpr"
      | "UnaryExpr"
      | "BinaryExpr";
  }
>;

const INTEGER_SUFFIX = /(lu|li|u|i)$/;
const FLOAT_SUFFIX = /(lf|f|h)$/;

const INT_SUFFIX_LIMITS: Record<string, { min: bigint; max: bigint }> = {
  i: { min: -(1n << 31n), max: (1n << 31n) - 1n },
  u: { min: 0n, max: (1n << 32n) - 1n },
  li: { min: -(1n << 63n), max: (1n << 63n) - 1n },
  lu: { min: 0n, max: (1n << 64n) - 1n },
};

const INT_TYPE_SUFFIXES: Record<string, string> = {
  i32: "i",
  u32: "u",
  i64: "li",
  u64: "lu",
};

const BOOL_BINARY_OPS: Record<
  string,
  (left: boolean, right: boolean) => boolean
> = {
  "&&": (left, right) => left && right,
  "||": (left, right) => left || right,
  "==": (left, right) => left === right,
  "!=": (left, right) => left !== right,
};

const INT_COMPARISON_OPS: Record<
  string,
  (left: bigint, right: bigint) => boolean
> = {
  "==": (left, right) => left === right,
  "!=": (left, right) => left !== right,
  "<": (left, right) => left < right,
  ">": (left, right) => left > right,
  "<=": (left, right) => left <= right,
  ">=": (left, right) => left >= right,
};

const INT_BINARY_OPS: Record<
  string,
  (left: bigint, right: bigint) => bigint | undefined
> = {
  "+": (left, right) => left + right,
  "-": (left, right) => left - right,
  "*": (left, right) => left * right,
  "/": (left, right) => (right === 0n ? undefined : left / right),
  "%": (left, right) => (right === 0n ? undefined : left % right),
  "&": (left, right) => left & right,
  "|": (left, right) => left | right,
  "^": (left, right) => left ^ right,
  "<<": (left, right) => (isSafeShiftAmount(right) ? left << right : undefined),
  ">>": (left, right) => (isSafeShiftAmount(right) ? left >> right : undefined),
};

type ExprContext = SemanticExpressionContext;
type RemovableConditionContext = "if" | "while";

interface FoldConstantsOptions {
  readonly allowLongerRemovableConditionFolds?: boolean;
}

interface ConstWalkScope {
  bindings: ConstScope;
  exprContext: ExprContext;
  removableCondition: RemovableConditionContext | undefined;
}

export function foldConstantsModule(
  ast: Module,
  options: FoldConstantsOptions = {},
): number {
  const moduleScope = new ConstScope();
  const globals = new GlobalConstResolver(ast, moduleScope);
  globals.populate();

  let count = 0;
  const replace = (
    ctx: { replace(node: Expr): void; scope: ConstWalkScope },
    current: Expr,
    next: Expr | undefined,
  ): void => {
    if (!next) return;
    if (
      !isRemovableConditionFold(ctx.scope, next, options) &&
      !isShorterOrEqualFold(current, next)
    )
      return;
    count++;
    ctx.replace(next);
  };

  walk(
    ast,
    createScopedWalkVisitor<ConstWalkScope>(
      {
        createChildScope(parent, reason) {
          return withBindings(
            parent,
            createConstChildScope(parent.bindings, reason),
          );
        },
        declare(node, scope) {
          if (node.kind === "Parameter" || node.kind === "VarDecl") {
            scope.bindings.shadow(node.name);
          } else if (node.kind === "LexicalDecl") {
            updateLocalBinding(node, scope.bindings);
          }
        },
      },
      {
        enter(_node, ctx) {
          // Function and builtin names are encoded as the callee of CallExpr; do not
          // replace those identifier references with constants.
          if (ctx.role === "callee") ctx.skip();
        },
        edge(ctx, scoped) {
          if (ctx.role !== "expr" && ctx.role !== "callee") return scoped;
          return withExpressionEdgeContext(ctx, scoped);
        },
        leave(node, ctx) {
          if (ctx.role !== "callee" && isExprNode(node)) {
            if (
              ctx.scope.exprContext === "value" &&
              node.kind === "IdentExpr"
            ) {
              replace(ctx, node, constExprForBinding(node, ctx.scope.bindings));
              return;
            }
            replace(ctx, node, foldConstantExpr(node, ctx.scope.bindings));
          }
        },
      },
    ),
    {
      scope: {
        bindings: moduleScope,
        exprContext: "value",
        removableCondition: undefined,
      } satisfies ConstWalkScope,
    },
  );

  return count;
}

function createConstChildScope(
  parent: ConstScope,
  reason: ScopeReason,
): ConstScope {
  return parent.child();
}

export function childExprContext(
  edge: AstChildSpec,
  current: ExprContext,
): ExprContext {
  return deriveExpressionContext(edge, current);
}

function withBindings(
  scope: ConstWalkScope,
  bindings: ConstScope,
): ConstWalkScope {
  return {
    ...scope,
    bindings,
    exprContext: "value",
    removableCondition: undefined,
  };
}

function withExpressionEdgeContext(
  ctx: WalkEdgeContext<ConstWalkScope>,
  scope: ConstWalkScope,
): ConstWalkScope {
  return {
    ...scope,
    exprContext: childExprContext(ctx.edgeMeta, ctx.scope.exprContext),
    removableCondition: childRemovableConditionContext(ctx),
  };
}

function childRemovableConditionContext(
  ctx: WalkEdgeContext<ConstWalkScope>,
): RemovableConditionContext | undefined {
  const direct = removableConditionContextForEdge(ctx);
  if (direct) return direct;
  return ctx.scope.removableCondition &&
    ctx.parent.kind === "ParenExpr" &&
    ctx.field === "expr"
    ? ctx.scope.removableCondition
    : undefined;
}

function removableConditionContextForEdge(
  ctx: WalkEdgeContext<ConstWalkScope>,
): RemovableConditionContext | undefined {
  if (ctx.role !== "expr" || ctx.field !== "condition") return undefined;
  if (ctx.parent.kind === "IfStmt") return "if";
  if (ctx.parent.kind === "WhileStmt") return "while";
  return undefined;
}

class GlobalConstResolver {
  private readonly declarations = new Map<
    string,
    Extract<Module["declarations"][number], { kind: "LexicalDecl" }>
  >();
  private readonly cache = new Map<string, ConstBinding | undefined>();
  private readonly resolving = new Set<string>();

  constructor(
    module: Module,
    private readonly scope: ConstScope,
  ) {
    for (const decl of module.declarations) {
      if (decl.kind === "LexicalDecl" && decl.isConst)
        this.declarations.set(decl.name, decl);
    }
  }

  populate(): void {
    for (const name of this.declarations.keys()) {
      const binding = this.resolve(name);
      if (binding) this.scope.setConstant(name, binding.value);
    }
  }

  private resolve(name: string): ConstBinding | undefined {
    if (this.cache.has(name)) return this.cache.get(name);
    if (this.resolving.has(name)) return undefined;
    const decl = this.declarations.get(name);
    if (!decl) return undefined;

    this.resolving.add(name);
    const resolvingScope = new ResolvingConstScope(this.scope, (lookupName) =>
      this.resolve(lookupName),
    );
    const value = typedConstValue(
      constValue(decl.init, resolvingScope),
      decl.type,
    );
    this.resolving.delete(name);

    const binding: ConstBinding | undefined = value
      ? { kind: "constant", value }
      : undefined;
    this.cache.set(name, binding);
    return binding;
  }
}

function updateLocalBinding(
  decl: Extract<Stmt, { kind: "LexicalDecl" }>,
  scope: ConstScope,
): void {
  if (!decl.isConst) {
    scope.shadow(decl.name);
    return;
  }
  const value = typedConstValue(constValue(decl.init, scope), decl.type);
  if (value) scope.setConstant(decl.name, value);
  else scope.shadow(decl.name);
}

function constExprForBinding(
  expr: Extract<Expr, { kind: "IdentExpr" }>,
  scope: ConstScope,
): Expr | undefined {
  const binding = scope.lookup(expr.name);
  return binding?.kind === "constant"
    ? constExpr(binding.value, expr)
    : undefined;
}

function foldConstantExpr(expr: Expr, scope: ConstScope): Expr | undefined {
  switch (expr.kind) {
    case "UnaryExpr": {
      const value = evalConstUnary(expr.op, constValue(expr.operand, scope));
      if (!value) return undefined;

      const next = constExpr(value, expr);
      return isSameUnaryMinus(expr, next) ? undefined : next;
    }
    case "BinaryExpr": {
      const value = evalConstBinary(
        expr.op,
        constValue(expr.left, scope),
        constValue(expr.right, scope),
      );
      return value ? constExpr(value, expr) : undefined;
    }
    default:
      return undefined;
  }
}

function constValue(expr: Expr, scope?: ConstScope): ConstValue | undefined {
  switch (expr.kind) {
    case "LiteralExpr":
      if (expr.literalKind === "bool") return boolValue(expr.value === "true");
      if (expr.literalKind !== "int") return undefined;
      return parseIntegerLiteral(expr.value);
    case "IdentExpr": {
      const binding = scope?.lookup(expr.name);
      return binding?.kind === "constant" ? binding.value : undefined;
    }
    case "ParenExpr":
      return constValue(expr.expr, scope);
    case "UnaryExpr":
      return evalConstUnary(expr.op, constValue(expr.operand, scope));
    case "BinaryExpr":
      return evalConstBinary(
        expr.op,
        constValue(expr.left, scope),
        constValue(expr.right, scope),
      );
    default:
      return undefined;
  }
}

function typedConstValue(
  value: ConstValue | undefined,
  type?: TypeNode,
): ConstValue | undefined {
  if (!value || !type) return value;
  if (type.kind !== "NamedType" || type.typeParams.length > 0) return undefined;
  if (type.name === "bool") return value.kind === "bool" ? value : undefined;

  const suffix = INT_TYPE_SUFFIXES[type.name];
  if (!suffix || value.kind !== "int") return undefined;
  if (value.suffix !== "" && value.suffix !== suffix) return undefined;
  if (!isIntegerInSuffixRange(value.value, suffix)) return undefined;
  return intValue(value.value, suffix);
}

function evalConstUnary(
  op: string,
  value: ConstValue | undefined,
): ConstValue | undefined {
  if (!value) return undefined;
  if (op === "!" && value.kind === "bool") return boolValue(!value.value);
  if (op === "-" && value.kind === "int" && !isUnsignedSuffix(value.suffix)) {
    return intValue(-value.value, value.suffix);
  }
  return undefined;
}

function evalConstBinary(
  op: string,
  left: ConstValue | undefined,
  right: ConstValue | undefined,
): ConstValue | undefined {
  if (!left || !right) return undefined;

  if (left.kind === "bool" && right.kind === "bool") {
    const evalBool = BOOL_BINARY_OPS[op];
    return evalBool ? boolValue(evalBool(left.value, right.value)) : undefined;
  }

  if (left.kind !== "int" || right.kind !== "int") {
    return undefined;
  }

  const operands = compatibleIntOperands(op, left, right);
  if (!operands) return undefined;
  left = operands.left;
  right = operands.right;

  const compare = INT_COMPARISON_OPS[op];
  if (compare) return boolValue(compare(left.value, right.value));

  const evalInt = INT_BINARY_OPS[op];
  if (!evalInt) return undefined;

  const value = evalInt(left.value, right.value);
  if (value === undefined || !isIntegerInSuffixRange(value, left.suffix)) {
    return undefined;
  }
  return intValue(value, left.suffix);
}

function compatibleIntOperands(
  op: string,
  left: IntValue,
  right: IntValue,
): { left: IntValue; right: IntValue } | undefined {
  if (left.suffix === right.suffix) return { left, right };
  if (op === "<<" || op === ">>") return undefined;

  if (left.suffix === "")
    return coerceAbstractInt(left, right.suffix)
      ? { left: intValue(left.value, right.suffix), right }
      : undefined;

  if (right.suffix === "")
    return coerceAbstractInt(right, left.suffix)
      ? { left, right: intValue(right.value, left.suffix) }
      : undefined;

  return undefined;
}

function coerceAbstractInt(value: IntValue, suffix: string): boolean {
  return value.suffix === "" && isIntegerInSuffixRange(value.value, suffix);
}

function parseIntegerLiteral(value: string): IntValue | undefined {
  const scan = scanNumericLiteral(value, 0);
  if (!scan || scan.length !== value.length) return undefined;
  const parsed = parseIntegerLiteralValue(scan);
  return parsed === undefined ? undefined : intValue(parsed, scan.suffix);
}

function boolValue(value: boolean): BoolValue {
  return { kind: "bool", value };
}

function intValue(value: bigint, suffix: string): IntValue {
  return { kind: "int", value, suffix };
}

function constExpr(value: ConstValue, like: Expr): Expr {
  return value.kind === "bool"
    ? boolLiteral(value.value, like)
    : intExpr(value.value, value.suffix, like);
}

function boolLiteral(value: boolean, like: Expr): Expr {
  const literal: Expr = {
    kind: "LiteralExpr",
    literalKind: "bool",
    value: value ? "true" : "false",
  };
  if (like.span) literal.span = like.span;
  return literal;
}

function intExpr(value: bigint, suffix: string, like: Expr): Expr {
  const abs = value < 0n ? -value : value;
  const literal: Expr = {
    kind: "LiteralExpr",
    literalKind: "int",
    value: `${abs.toString(10)}${suffix}`,
  };
  if (like.span) literal.span = like.span;
  if (value >= 0n) return literal;
  const unary: Expr = { kind: "UnaryExpr", op: "-", operand: literal };
  if (like.span) unary.span = like.span;
  return unary;
}

function isUnsignedSuffix(suffix: string): boolean {
  return suffix === "u" || suffix === "lu";
}

function isSafeShiftAmount(value: bigint): boolean {
  return value >= 0n && value <= 128n;
}

function isIntegerInSuffixRange(value: bigint, suffix: string): boolean {
  const limits = INT_SUFFIX_LIMITS[suffix];
  if (!limits) return true;
  return value >= limits.min && value <= limits.max;
}

function isSameUnaryMinus(
  before: Extract<Expr, { kind: "UnaryExpr" }>,
  after: Expr,
): boolean {
  return (
    before.op === "-" &&
    after.kind === "UnaryExpr" &&
    after.op === "-" &&
    before.operand.kind === "LiteralExpr" &&
    after.operand.kind === "LiteralExpr" &&
    before.operand.value === after.operand.value &&
    before.operand.literalKind === after.operand.literalKind
  );
}

function isRemovableConditionFold(
  scope: ConstWalkScope,
  after: Expr,
  options: FoldConstantsOptions,
): boolean {
  if (!options.allowLongerRemovableConditionFolds) return false;
  if (!scope.removableCondition) return false;
  if (after.kind !== "LiteralExpr" || after.literalKind !== "bool")
    return false;

  if (scope.removableCondition === "if") return true;
  return after.value === "false";
}

function isShorterOrEqualFold(before: Expr, after: Expr): boolean {
  return (
    foldedExprLength(after as FoldableExpr) <=
    foldedExprLength(before as FoldableExpr)
  );
}

function foldedExprLength(expr: FoldableExpr): number {
  switch (expr.kind) {
    case "IdentExpr":
      return expr.name.length;
    case "LiteralExpr":
      return expr.value.length;
    case "ParenExpr":
      return foldedExprLength(expr.expr as FoldableExpr) + 2;
    case "UnaryExpr":
      return expr.op.length + foldedExprLength(expr.operand as FoldableExpr);
    case "BinaryExpr":
      return (
        foldedExprLength(expr.left as FoldableExpr) +
        expr.op.length +
        foldedExprLength(expr.right as FoldableExpr)
      );
  }
}

export function normalizeLiteralsModule(ast: Module): number {
  let count = 0;
  walk(ast, {
    enter(node) {
      if (node.kind !== "LiteralExpr") return;
      const next = normalizeLiteral(node.value, node.literalKind);
      if (next !== node.value) {
        node.value = next;
        count++;
      }
    },
  });
  return count;
}

function normalizeLiteral(
  value: string,
  kind: "int" | "float" | "bool",
): string {
  if (kind === "bool") return value;
  return normalizeNumericLiteral(value);
}

export function removeParensModule(ast: Module): number {
  let count = 0;
  walk(ast, {
    leave(node, ctx) {
      if (node.kind !== "ParenExpr") return;
      count++;
      ctx.replace(node.expr);
    },
  });
  return count;
}
