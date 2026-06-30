import type {
  Attribute,
  BlockStmt,
  Decl,
  Expr,
  Module,
  Stmt,
  SwitchCaseClause,
  SwitchSelector,
  TypeNode,
} from "./ast.js";
import { BINARY_PRECEDENCE } from "./internal/syntax.js";
import {
  firstTokenLexeme,
  lastTokenLexeme,
  tokenBoundarySpace,
} from "./internal/token-boundary.js";

/** Options for {@link encode}. */
export interface EncodeOptions {
  /** Emit compact code without whitespace. */
  minify?: boolean;
  /** Indentation string used when {@link EncodeOptions.minify} is false. */
  indent?: string;
  /** Keep explicit parentheses in the output. */
  preserveParens?: boolean;
}

const EXPR_PRECEDENCE = BINARY_PRECEDENCE;
const PREFIX_PREC = 11;
const POSTFIX_PREC = 12;

interface Ctx {
  min: boolean;
  indent: string;
  level: number;
  preserveParens: boolean;
}

type DeclEmitter<K extends Decl["kind"]> = (
  node: Extract<Decl, { kind: K }>,
  ctx: Ctx,
) => string;
type TypeEmitter<K extends TypeNode["kind"]> = (
  node: Extract<TypeNode, { kind: K }>,
  ctx: Ctx,
) => string;
type StmtEmitter<K extends Stmt["kind"]> = (
  node: Extract<Stmt, { kind: K }>,
  ctx: Ctx,
) => string;
type ExprEmitter<K extends Expr["kind"]> = (
  node: Extract<Expr, { kind: K }>,
  ctx: Ctx,
  parentPrec: number,
  right: boolean,
) => string;

/**
 * Converts a WGSL AST back into source text.
 *
 * @param module - The AST module to encode.
 * @param options - Formatting options.
 * @returns WGSL source text.
 */
export function encode(module: Module, options: EncodeOptions = {}): string {
  const ctx = encodeContext(options);
  const sep = ctx.min ? "" : "\n";
  return (
    module.declarations
      .map((d) => emitDecl(d, ctx))
      .join(ctx.min ? "" : "\n\n") + sep
  );
}

export function encodeStatementListFragment(
  block: BlockStmt,
  options: EncodeOptions = {},
): string {
  const ctx = encodeContext(options);
  const sep = ctx.min ? "" : "\n";
  return block.statements.map((s) => emitStmt(s, ctx)).join(sep) + sep;
}

function encodeContext(options: EncodeOptions): Ctx {
  return {
    min: options.minify ?? false,
    indent: options.indent ?? "  ",
    level: 0,
    preserveParens: options.preserveParens ?? false,
  };
}

const DECL_EMITTERS = {
  EnableDecl: (d, ctx) => `enable ${d.extensions.join(ctx.min ? "," : ", ")};`,
  DiagnosticDecl: (d) => `diagnostic(${d.severity},${d.rule});`,
  StructDecl: emitStructDecl,
  FunctionDecl: emitFunctionDecl,
  VarDecl: (d, ctx) =>
    `${emitAttributes(d.attributes, ctx)}${emitVar(d, ctx)};`,
  LexicalDecl: emitLexicalDecl,
  OverrideDecl: (d, ctx) =>
    `${emitAttributes(d.attributes, ctx)}override ${d.name}${d.type ? `${ctx.min ? ":" : ": "}${emitType(d.type, ctx)}` : ""}${d.init ? `${ctx.min ? "=" : " = "}${emitExpr(d.init, ctx)}` : ""};`,
  AliasDecl: (d, ctx) =>
    `alias ${d.name}${ctx.min ? "=" : " = "}${emitType(d.type, ctx)};`,
  ConstAssertDecl: emitConstAssert,
} satisfies { [K in Decl["kind"]]: DeclEmitter<K> };

function emitDecl(d: Decl, ctx: Ctx): string {
  return DECL_EMITTERS[d.kind](d as never, ctx);
}

function emitStructDecl(
  d: Extract<Decl, { kind: "StructDecl" }>,
  ctx: Ctx,
): string {
  const head = `${emitAttributes(d.attributes, ctx)}struct ${d.name}`;
  if (ctx.min)
    return `${head}{${d.members.map((m) => `${emitAttributes(m.attributes, ctx)}${m.name}:${emitType(m.type, ctx)}`).join(",")}}`;
  const members = d.members
    .map(
      (m) =>
        `${pad(ctx, 1)}${emitAttributes(m.attributes, ctx)}${m.name}: ${emitType(m.type, ctx)},`,
    )
    .join("\n");
  return `${head} {\n${members}\n}`;
}

function emitFunctionDecl(
  d: Extract<Decl, { kind: "FunctionDecl" }>,
  ctx: Ctx,
): string {
  const params = d.params
    .map(
      (p) =>
        `${emitAttributes(p.attributes, ctx)}${p.name}${ctx.min ? ":" : ": "}${emitType(p.type, ctx)}`,
    )
    .join(ctx.min ? "," : ", ");
  const ret = d.returnType
    ? `${ctx.min ? "->" : " -> "}${emitAttributes(d.returnAttrs, ctx)}${emitType(d.returnType, ctx)}`
    : "";
  return `${emitAttributes(d.attributes, ctx)}fn ${d.name}(${params})${ret}${ctx.min ? "" : " "}${emitBlock(d.body, ctx)}`;
}

function emitAttributes(attrs: Attribute[], ctx: Ctx): string {
  if (attrs.length === 0) return "";
  const parts = attrs.map(
    (a) =>
      `@${a.name}${a.args.length ? `(${a.args.map((x) => emitExpr(x, ctx)).join(ctx.min ? "," : ", ")})` : ""}`,
  );
  if (!ctx.min) return parts.join(" ") + " ";
  return parts.join("") + attributeTrailingSeparator(attrs);
}

function attributeTrailingSeparator(attrs: Attribute[]): string {
  const last = attrs[attrs.length - 1];
  // A no-argument attribute followed immediately by an identifier or keyword
  // merges lexically (for example `@fragmentfn`). Preserve one required token
  // boundary while still allowing argumented attributes such as `@location(0)T`.
  return last && last.args.length === 0 ? " " : "";
}

const TYPE_EMITTERS = {
  NamedType: (t, ctx) =>
    t.typeParams.length
      ? `${t.name}<${t.typeParams.map((p) => emitType(p, ctx)).join(ctx.min ? "," : ", ")}>`
      : t.name,
  ArrayType: (t, ctx) =>
    `array<${emitType(t.element, ctx)}${t.size ? `${ctx.min ? "," : ", "}${emitExpr(t.size, ctx)}` : ""}>`,
  BindingArrayType: (t, ctx) =>
    `binding_array<${emitType(t.element, ctx)}${t.size ? `${ctx.min ? "," : ", "}${emitExpr(t.size, ctx)}` : ""}>`,
  PtrType: (t, ctx) =>
    `ptr<${t.addressSpace}${ctx.min ? "," : ", "}${emitType(t.pointeeType, ctx)}${t.accessMode ? `${ctx.min ? "," : ", "}${t.accessMode}` : ""}>`,
} satisfies { [K in TypeNode["kind"]]: TypeEmitter<K> };

function emitType(t: TypeNode, ctx: Ctx): string {
  return TYPE_EMITTERS[t.kind](t as never, ctx);
}

function emitBlock(block: BlockStmt, ctx: Ctx): string {
  if (ctx.min)
    return `{${block.statements.map((s) => emitStmt(s, ctx)).join("")}}`;
  if (block.statements.length === 0) return "{}";
  const next = { ...ctx, level: ctx.level + 1 };
  return `{\n${block.statements.map((s) => pad(next, 0) + emitStmt(s, next)).join("\n")}\n${pad(ctx, 0)}}`;
}

const STMT_EMITTERS = {
  BlockStmt: emitBlock,
  ReturnStmt: (s, ctx) =>
    `return${s.value ? ` ${emitExpr(s.value, ctx)}` : ""};`,
  IfStmt: emitIfStmt,
  ForStmt: (s, ctx) =>
    `for(${s.init ? emitForPart(s.init, ctx) : ""};${s.condition ? emitExpr(s.condition, ctx) : ""};${s.update ? emitForPart(s.update, ctx) : ""})${ctx.min ? "" : " "}${emitBlock(s.body, ctx)}`,
  WhileStmt: (s, ctx) =>
    `while ${emitExpr(s.condition, ctx)}${ctx.min ? "" : " "}${emitBlock(s.body, ctx)}`,
  LoopStmt: emitLoopStmt,
  BreakStmt: () => "break;",
  BreakIfStmt: (s, ctx) => `break if ${emitExpr(s.condition, ctx)};`,
  ContinueStmt: () => "continue;",
  DiscardStmt: () => "discard;",
  AssignStmt: (s, ctx) =>
    `${emitExpr(s.left, ctx)}${ctx.min ? s.op : ` ${s.op} `}${s.right ? emitExpr(s.right, ctx) : ""};`,
  ExprStmt: (s, ctx) => `${emitExpr(s.expr, ctx)};`,
  SwitchStmt: emitSwitchStmt,
  VarDecl: (s, ctx) => `${emitVar(s, ctx)};`,
  LexicalDecl: emitLexicalDecl,
  ConstAssertDecl: emitConstAssert,
} satisfies { [K in Stmt["kind"]]: StmtEmitter<K> };

function emitStmt(s: Stmt, ctx: Ctx): string {
  return STMT_EMITTERS[s.kind](s as never, ctx);
}

function emitIfStmt(s: Extract<Stmt, { kind: "IfStmt" }>, ctx: Ctx): string {
  const elsePart = s.else
    ? s.else.kind === "IfStmt"
      ? `${ctx.min ? "else " : " else "}${emitStmt(s.else, ctx)}`
      : `${ctx.min ? "else" : " else "}${emitBlock(s.else, ctx)}`
    : "";
  return `if ${emitExpr(s.condition, ctx)}${ctx.min ? "" : " "}${emitBlock(s.body, ctx)}${elsePart}`;
}

function emitLoopStmt(
  s: Extract<Stmt, { kind: "LoopStmt" }>,
  ctx: Ctx,
): string {
  if (ctx.min)
    return `loop{${s.body.statements.map((x) => emitStmt(x, ctx)).join("")}${s.continuing ? `continuing${emitBlock(s.continuing, ctx)}` : ""}}`;
  return `loop ${emitLoopBody(s.body, s.continuing, ctx)}`;
}

function emitSwitchStmt(
  s: Extract<Stmt, { kind: "SwitchStmt" }>,
  ctx: Ctx,
): string {
  if (ctx.min)
    return `switch ${emitExpr(s.selector, ctx)}{${s.cases.map((c) => emitSwitchCase(c, ctx)).join("")}}`;
  return `switch ${emitExpr(s.selector, ctx)} {\n${s.cases.map((c) => pad(ctx, 1) + emitSwitchCase(c, { ...ctx, level: ctx.level + 1 })).join("\n")}\n${pad(ctx, 0)}}`;
}

function emitForPart(s: Stmt, ctx: Ctx): string {
  const out = emitStmt(s, { ...ctx, min: true });
  return out.endsWith(";") ? out.slice(0, -1) : out;
}

function emitVar(
  v: Extract<Stmt | Decl, { kind: "VarDecl" }>,
  ctx: Ctx,
): string {
  const space = v.addressSpace
    ? `<${v.addressSpace}${v.accessMode ? `${ctx.min ? "," : ", "}${v.accessMode}` : ""}>`
    : "";
  return `var${space} ${v.name}${v.type ? `${ctx.min ? ":" : ": "}${emitType(v.type, ctx)}` : ""}${v.init ? `${ctx.min ? "=" : " = "}${emitExpr(v.init, ctx)}` : ""}`;
}

function emitLexicalDecl(
  d: Extract<Decl | Stmt, { kind: "LexicalDecl" }>,
  ctx: Ctx,
): string {
  return `${d.isConst ? "const" : "let"} ${d.name}${d.type ? `${ctx.min ? ":" : ": "}${emitType(d.type, ctx)}` : ""}${ctx.min ? "=" : " = "}${emitExpr(d.init, ctx)};`;
}

function emitConstAssert(
  d: Extract<Decl | Stmt, { kind: "ConstAssertDecl" }>,
  ctx: Ctx,
): string {
  return `const_assert ${emitExpr(d.condition, ctx)};`;
}

function emitLoopBody(
  body: BlockStmt,
  continuing: BlockStmt | undefined,
  ctx: Ctx,
): string {
  const statements = [
    ...body.statements.map((s) =>
      emitStmt(s, { ...ctx, level: ctx.level + 1 }),
    ),
  ];
  if (continuing)
    statements.push(
      `continuing ${emitBlock(continuing, { ...ctx, level: ctx.level + 1 })}`,
    );
  if (statements.length === 0) return "{}";
  return `{\n${statements.map((s) => pad(ctx, 1) + s).join("\n")}\n${pad(ctx, 0)}}`;
}

function emitSwitchCase(c: SwitchCaseClause, ctx: Ctx): string {
  const selectors = c.selectors.map((selector) =>
    emitSwitchSelector(selector, ctx),
  );
  const firstIsDefault = c.selectors[0]?.kind === "DefaultSelector";
  const head = firstIsDefault
    ? selectors.join(ctx.min ? "," : ", ")
    : `case ${selectors.join(ctx.min ? "," : ", ")}`;
  if (ctx.min) return `${head}:${emitBlock(c.body, ctx)}`;
  return `${head}: ${emitBlock(c.body, ctx)}`;
}

function emitSwitchSelector(selector: SwitchSelector, ctx: Ctx): string {
  return selector.kind === "DefaultSelector"
    ? "default"
    : emitExpr(selector.expr, ctx);
}

const EXPR_EMITTERS = {
  IdentExpr: (e) => e.name,
  LiteralExpr: (e) => e.value,
  ParenExpr: emitParenExpr,
  UnaryExpr: emitUnaryExpr,
  BinaryExpr: emitBinaryExpr,
  CallExpr: (e, ctx) => {
    const callee =
      e.callee.kind === "IdentExpr"
        ? e.callee.name
        : emitExpr(e.callee, ctx, POSTFIX_PREC);
    return `${callee}(${e.args.map((a) => emitExpr(a, ctx)).join(ctx.min ? "," : ", ")})`;
  },
  IndexExpr: (e, ctx) =>
    `${emitExpr(e.expr, ctx, POSTFIX_PREC)}[${emitExpr(e.index, ctx)}]`,
  MemberExpr: (e, ctx) => {
    const base = emitExpr(e.expr, ctx, POSTFIX_PREC);
    return `${base}${tokenBoundarySpace(lastTokenLexeme(base), ".")}.${e.member}`;
  },
  ConstructExpr: (e, ctx) =>
    `${emitType(e.type, ctx)}(${e.args.map((a) => emitExpr(a, ctx)).join(ctx.min ? "," : ", ")})`,
  BitcastExpr: (e, ctx) =>
    `bitcast<${emitType(e.type, ctx)}>(${emitExpr(e.expr, ctx)})`,
} satisfies { [K in Expr["kind"]]: ExprEmitter<K> };

function emitExpr(e: Expr, ctx: Ctx, parentPrec = 0, right = false): string {
  return EXPR_EMITTERS[e.kind](e as never, ctx, parentPrec, right);
}

function emitParenExpr(
  e: Extract<Expr, { kind: "ParenExpr" }>,
  ctx: Ctx,
  parentPrec: number,
  right: boolean,
): string {
  const inner = emitExpr(
    e.expr,
    ctx,
    ctx.preserveParens ? 0 : parentPrec,
    right,
  );
  return ctx.preserveParens ? `(${inner})` : inner;
}

function emitUnaryExpr(
  e: Extract<Expr, { kind: "UnaryExpr" }>,
  ctx: Ctx,
  parentPrec: number,
): string {
  const operand = emitExpr(e.operand, ctx, PREFIX_PREC);
  const out = `${e.op}${tokenBoundarySpace(e.op, firstTokenLexeme(operand))}${operand}`;
  return PREFIX_PREC < parentPrec ? `(${out})` : out;
}

function emitBinaryExpr(
  e: Extract<Expr, { kind: "BinaryExpr" }>,
  ctx: Ctx,
  parentPrec: number,
): string {
  const prec = EXPR_PRECEDENCE.get(e.op) ?? 0;
  const left = emitExpr(e.left, ctx, prec, false);
  const rightText = emitExpr(
    e.right,
    ctx,
    prec + (isAssociative(e.op) ? 0 : 1),
    true,
  );
  const op = ctx.min ? emitMinifiedBinaryOp(e.op, rightText) : ` ${e.op} `;
  const out = `${left}${op}${rightText}`;
  return prec < parentPrec ? `(${out})` : out;
}

function emitMinifiedBinaryOp(op: string, rightText: string): string {
  return `${op}${tokenBoundarySpace(op, firstTokenLexeme(rightText))}`;
}

function isAssociative(op: string): boolean {
  return op === "&" || op === "|" || op === "^" || op === "&&" || op === "||";
}

function pad(ctx: Ctx, extra: number): string {
  return ctx.indent.repeat(ctx.level + extra);
}
