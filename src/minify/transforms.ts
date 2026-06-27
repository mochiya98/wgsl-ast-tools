import type { Expr, Module } from "../ast.js";
import { walkModule } from "../walk.js";

type BoolValue = { kind: "bool"; value: boolean };
type IntValue = { kind: "int"; value: bigint; suffix: string };
type ConstValue = BoolValue | IntValue;
type FoldableExpr = Extract<Expr, { kind: "LiteralExpr" | "ParenExpr" | "UnaryExpr" | "BinaryExpr" }>;

const INTEGER_SUFFIX = /(lu|li|u|i)$/;
const FLOAT_SUFFIX = /(lf|f|h)$/;

const INT_SUFFIX_LIMITS: Record<string, { min: bigint; max: bigint }> = {
  i: { min: -(1n << 31n), max: (1n << 31n) - 1n },
  u: { min: 0n, max: (1n << 32n) - 1n },
  li: { min: -(1n << 63n), max: (1n << 63n) - 1n },
  lu: { min: 0n, max: (1n << 64n) - 1n },
};

const BOOL_BINARY_OPS: Record<string, (left: boolean, right: boolean) => boolean> = {
  "&&": (left, right) => left && right,
  "||": (left, right) => left || right,
  "==": (left, right) => left === right,
  "!=": (left, right) => left !== right,
};

const INT_COMPARISON_OPS: Record<string, (left: bigint, right: bigint) => boolean> = {
  "==": (left, right) => left === right,
  "!=": (left, right) => left !== right,
  "<": (left, right) => left < right,
  ">": (left, right) => left > right,
  "<=": (left, right) => left <= right,
  ">=": (left, right) => left >= right,
};

const INT_BINARY_OPS: Record<string, (left: bigint, right: bigint) => bigint | undefined> = {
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

export function foldConstantsModule(ast: Module): number {
  let count = 0;

  walkModule(ast, {
    leaveExpr(expr) {
      const folded = foldConstantExpr(expr);
      if (!folded || !isShorterOrEqualFold(expr, folded)) return expr;
      count++;
      return folded;
    },
  });

  return count;
}

function foldConstantExpr(expr: Expr): Expr | undefined {
  switch (expr.kind) {
    case "UnaryExpr": {
      const value = evalConstUnary(expr.op, constValue(expr.operand));
      if (!value) return undefined;

      const next = constExpr(value, expr);
      return isSameUnaryMinus(expr, next) ? undefined : next;
    }
    case "BinaryExpr": {
      const value = evalConstBinary(
        expr.op,
        constValue(expr.left),
        constValue(expr.right),
      );
      return value ? constExpr(value, expr) : undefined;
    }
    default:
      return undefined;
  }
}

function constValue(expr: Expr): ConstValue | undefined {
  switch (expr.kind) {
    case "LiteralExpr":
      if (expr.literalKind === "bool") return boolValue(expr.value === "true");
      if (expr.literalKind !== "int") return undefined;
      return parseIntegerLiteral(expr.value);
    case "ParenExpr":
      return constValue(expr.expr);
    case "UnaryExpr":
      return evalConstUnary(expr.op, constValue(expr.operand));
    default:
      return undefined;
  }
}

function evalConstUnary(op: string, value: ConstValue | undefined): ConstValue | undefined {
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

  if (left.kind !== "int" || right.kind !== "int" || left.suffix !== right.suffix) {
    return undefined;
  }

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

function parseIntegerLiteral(value: string): IntValue | undefined {
  const { body, suffix } = splitNumericSuffix(value, INTEGER_SUFFIX);
  const parsed = parseIntegerBody(body);
  return parsed ? intValue(parsed.value, suffix) : undefined;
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
  const literal: Expr = { kind: "LiteralExpr", literalKind: "bool", value: value ? "true" : "false" };
  if (like.span) literal.span = like.span;
  return literal;
}

function intExpr(value: bigint, suffix: string, like: Expr): Expr {
  const abs = value < 0n ? -value : value;
  const literal: Expr = { kind: "LiteralExpr", literalKind: "int", value: `${abs.toString(10)}${suffix}` };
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

function isSameUnaryMinus(before: Extract<Expr, { kind: "UnaryExpr" }>, after: Expr): boolean {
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

function isShorterOrEqualFold(before: Expr, after: Expr): boolean {
  return foldedExprLength(after as FoldableExpr) <= foldedExprLength(before as FoldableExpr);
}

function foldedExprLength(expr: FoldableExpr): number {
  switch (expr.kind) {
    case "LiteralExpr":
      return expr.value.length;
    case "ParenExpr":
      return foldedExprLength(expr.expr as FoldableExpr) + 2;
    case "UnaryExpr":
      return expr.op.length + foldedExprLength(expr.operand as FoldableExpr);
    case "BinaryExpr":
      return foldedExprLength(expr.left as FoldableExpr) + expr.op.length + foldedExprLength(expr.right as FoldableExpr);
  }
}

export function normalizeLiteralsModule(ast: Module): number {
  let count = 0;
  walkModule(ast, {
    enterExpr(expr) {
      if (expr.kind !== "LiteralExpr") return;
      const next = normalizeLiteral(expr.value, expr.literalKind);
      if (next !== expr.value) {
        expr.value = next;
        count++;
      }
    },
  });
  return count;
}

function normalizeLiteral(value: string, kind: "int" | "float" | "bool"): string {
  if (kind === "bool") return value;
  if (kind === "int") return normalizeIntLiteral(value);
  return normalizeFloatLiteral(value);
}

function splitNumericSuffix(
  value: string,
  suffixPattern: RegExp,
): { body: string; suffix: string } {
  const suffix = value.match(suffixPattern)?.[1] ?? "";
  return {
    body: suffix ? value.slice(0, -suffix.length) : value,
    suffix,
  };
}

function normalizeIntLiteral(value: string): string {
  const { body, suffix } = splitNumericSuffix(value, INTEGER_SUFFIX);
  const parsed = parseIntegerBody(body);
  if (!parsed) return value;

  const decimal = parsed.value.toString(10) + suffix;
  const baseCandidate = parsed.prefix + parsed.digits.toLowerCase().replace(/^0+(?=[0-9a-f])/, "") + suffix;

  return shortestLiteral(value, [decimal, baseCandidate]);
}

function parseIntegerBody(body: string): { value: bigint; prefix: string; digits: string } | undefined {
  const lower = body.toLowerCase();
  let prefix = "";
  let digits = body;
  let radix = 10n;
  if (lower.startsWith("0x")) {
    prefix = "0x";
    digits = body.slice(2);
    radix = 16n;
  } else if (lower.startsWith("0b")) {
    prefix = "0b";
    digits = body.slice(2);
    radix = 2n;
  } else if (lower.startsWith("0o")) {
    prefix = "0o";
    digits = body.slice(2);
    radix = 8n;
  }
  if (digits.length === 0) return undefined;
  let value = 0n;
  for (const ch of digits.toLowerCase()) {
    const parsedDigit = parseInt(ch, 36);
    if (Number.isNaN(parsedDigit)) return undefined;
    const digit = BigInt(parsedDigit);
    if (digit >= radix) return undefined;
    value = value * radix + digit;
  }
  return { value, prefix, digits };
}

function normalizeFloatLiteral(value: string): string {
  const { body, suffix } = splitNumericSuffix(value, FLOAT_SUFFIX);
  if (/^0[xX]/.test(body)) return value;

  const match = body.match(/^(\d*)(?:\.(\d*))?(?:[eE]([+-]?)(\d+))?$/);
  if (!match) return value;
  if (!body.includes(".") && !/[eE]/.test(body)) return value;

  const hadDot = body.includes(".");
  const hadExponent = /[eE]/.test(body);
  let intPart = match[1]!;
  let fracPart = match[2];
  const expSign = match[3] ?? "";
  let expDigits = match[4] ?? "";

  intPart = intPart.replace(/^0+(?=\d)/, "");
  if (intPart === "" && (fracPart === undefined || fracPart === "")) intPart = "0";
  if (fracPart !== undefined) fracPart = fracPart.replace(/0+$/, "");
  if (expDigits) expDigits = expDigits.replace(/^0+(?=\d)/, "");

  const exponent = hadExponent ? `e${expSign === "-" ? "-" : ""}${expDigits || "0"}` : "";
  let mantissa: string;

  if (hadExponent) {
    if (fracPart && fracPart.length > 0) mantissa = `${intPart || "0"}.${fracPart}`;
    else mantissa = intPart || "0";
  } else {
    const fraction = fracPart && fracPart.length > 0 ? fracPart : "0";
    if ((intPart === "0" || intPart === "") && fraction !== "0") mantissa = `.${fraction}`;
    else mantissa = `${intPart || "0"}.${fraction}`;
  }

  return shortestLiteral(value, [`${mantissa}${exponent}${suffix}`]);
}

function shortestLiteral(original: string, candidates: string[]): string {
  let best = original;
  for (const candidate of candidates) {
    if (candidate.length < best.length || (candidate.length === best.length && candidate < best)) best = candidate;
  }
  return best;
}

export function removeParensModule(ast: Module): number {
  let count = 0;
  walkModule(ast, {
    leaveExpr(expr) {
      if (expr.kind !== "ParenExpr") return expr;
      count++;
      return expr.expr;
    },
  });
  return count;
}
