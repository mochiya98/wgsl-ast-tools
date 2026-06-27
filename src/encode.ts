import type {
  Attribute,
  BlockStmt,
  Decl,
  Expr,
  Module,
  Stmt,
  SwitchCaseClause,
  TypeNode,
} from "./ast.js";

/** Options for {@link encode}. */
export interface EncodeOptions {
  /** Emit compact code without whitespace. */
  minify?: boolean;
  /** Indentation string used when {@link EncodeOptions.minify} is false. */
  indent?: string;
  /** Keep explicit parentheses in the output. */
  preserveParens?: boolean;
}

const EXPR_PRECEDENCE = new Map<string, number>([
  ["||", 1],
  ["&&", 2],
  ["|", 3],
  ["^", 4],
  ["&", 5],
  ["==", 6],
  ["!=", 6],
  ["<", 7],
  [">", 7],
  ["<=", 7],
  [">=", 7],
  ["<<", 8],
  [">>", 8],
  ["+", 9],
  ["-", 9],
  ["*", 10],
  ["/", 10],
  ["%", 10],
]);
const PREFIX_PREC = 11;
const POSTFIX_PREC = 12;
const PRIMARY_PREC = 13;

interface Ctx {
  min: boolean;
  indent: string;
  level: number;
  preserveParens: boolean;
}

/**
 * Converts a WGSL AST back into source text.
 *
 * @param module - The AST module to encode.
 * @param options - Formatting options.
 * @returns WGSL source text.
 */
export function encode(module: Module, options: EncodeOptions = {}): string {
  const ctx: Ctx = {
    min: options.minify ?? false,
    indent: options.indent ?? "  ",
    level: 0,
    preserveParens: options.preserveParens ?? false,
  };
  const sep = ctx.min ? "" : "\n";
  return module.declarations.map((d) => emitDecl(d, ctx)).join(ctx.min ? "" : "\n\n") + sep;
}

function emitDecl(d: Decl, ctx: Ctx): string {
  switch (d.kind) {
    case "EnableDecl":
      return `enable ${d.extensions.join(ctx.min ? "," : ", ")};`;
    case "DiagnosticDecl":
      return `diagnostic(${d.severity},${d.rule});`;
    case "StructDecl": {
      const head = `${emitAttributes(d.attributes, ctx)}struct ${d.name}`;
      if (ctx.min) return `${head}{${d.members.map((m) => `${emitAttributes(m.attributes, ctx)}${m.name}:${emitType(m.type, ctx)}`).join(",")}}`;
      const members = d.members.map((m) => `${pad(ctx, 1)}${emitAttributes(m.attributes, ctx)}${m.name}: ${emitType(m.type, ctx)},`).join("\n");
      return `${head} {\n${members}\n}`;
    }
    case "FunctionDecl": {
      const params = d.params.map((p) => `${emitAttributes(p.attributes, ctx)}${p.name}${ctx.min ? ":" : ": "}${emitType(p.type, ctx)}`).join(ctx.min ? "," : ", ");
      const ret = d.returnType ? `${ctx.min ? "->" : " -> "}${emitAttributes(d.returnAttrs, ctx)}${emitType(d.returnType, ctx)}` : "";
      return `${emitAttributes(d.attributes, ctx)}fn ${d.name}(${params})${ret}${ctx.min ? "" : " "}${emitBlock(d.body, ctx)}`;
    }
    case "VarDecl":
      return `${emitAttributes(d.attributes, ctx)}${emitVar(d, ctx)};`;
    case "LexicalDecl":
      return `${d.isConst ? "const" : "let"} ${d.name}${d.type ? `${ctx.min ? ":" : ": "}${emitType(d.type, ctx)}` : ""}${ctx.min ? "=" : " = "}${emitExpr(d.init, ctx)};`;
    case "OverrideDecl":
      return `${emitAttributes(d.attributes, ctx)}override ${d.name}${d.type ? `${ctx.min ? ":" : ": "}${emitType(d.type, ctx)}` : ""}${d.init ? `${ctx.min ? "=" : " = "}${emitExpr(d.init, ctx)}` : ""};`;
    case "AliasDecl":
      return `alias ${d.name}${ctx.min ? "=" : " = "}${emitType(d.type, ctx)};`;
    case "ConstAssertDecl":
      return `const_assert ${emitExpr(d.condition, ctx)};`;
  }
}

function emitAttributes(attrs: Attribute[], ctx: Ctx): string {
  if (attrs.length === 0) return "";
  const parts = attrs.map((a) => `@${a.name}${a.args.length ? `(${a.args.map((x) => emitExpr(x, ctx)).join(ctx.min ? "," : ", ")})` : ""}`);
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

function emitType(t: TypeNode, ctx: Ctx): string {
  switch (t.kind) {
    case "NamedType":
      return t.typeParams.length ? `${t.name}<${t.typeParams.map((p) => emitType(p, ctx)).join(ctx.min ? "," : ", ")}>` : t.name;
    case "ArrayType":
      if (!t.element) return "array";
      return `array<${emitType(t.element, ctx)}${t.size ? `${ctx.min ? "," : ", "}${emitExpr(t.size, ctx)}` : ""}>`;
    case "BindingArrayType":
      return `binding_array<${emitType(t.element, ctx)}${t.size ? `${ctx.min ? "," : ", "}${emitExpr(t.size, ctx)}` : ""}>`;
    case "PtrType":
      return `ptr<${t.addressSpace}${ctx.min ? "," : ", "}${emitType(t.pointeeType, ctx)}${t.accessMode ? `${ctx.min ? "," : ", "}${t.accessMode}` : ""}>`;
  }
}

function emitBlock(block: BlockStmt, ctx: Ctx): string {
  if (ctx.min) return `{${block.statements.map((s) => emitStmt(s, ctx)).join("")}}`;
  if (block.statements.length === 0) return "{}";
  const next = { ...ctx, level: ctx.level + 1 };
  return `{\n${block.statements.map((s) => pad(next, 0) + emitStmt(s, next)).join("\n")}\n${pad(ctx, 0)}}`;
}

function emitStmt(s: Stmt, ctx: Ctx): string {
  switch (s.kind) {
    case "BlockStmt":
      return emitBlock(s, ctx);
    case "ReturnStmt":
      return `return${s.value ? `${ctx.min ? " " : " "}${emitExpr(s.value, ctx)}` : ""};`;
    case "IfStmt": {
      const elsePart = s.else
        ? s.else.kind === "IfStmt"
          ? `${ctx.min ? "else " : " else "}${emitStmt(s.else, ctx)}`
          : `${ctx.min ? "else" : " else "}${emitBlock(s.else, ctx)}`
        : "";
      return `if ${emitExpr(s.condition, ctx)}${ctx.min ? "" : " "}${emitBlock(s.body, ctx)}${elsePart}`;
    }
    case "ForStmt":
      return `for(${s.init ? emitForPart(s.init, ctx) : ""};${s.condition ? emitExpr(s.condition, ctx) : ""};${s.update ? emitForPart(s.update, ctx) : ""})${ctx.min ? "" : " "}${emitBlock(s.body, ctx)}`;
    case "WhileStmt":
      return `while${ctx.min ? " " : " "}${emitExpr(s.condition, ctx)}${ctx.min ? "" : " "}${emitBlock(s.body, ctx)}`;
    case "LoopStmt":
      if (ctx.min) return `loop{${s.body.statements.map((x) => emitStmt(x, ctx)).join("")}${s.continuing ? `continuing${emitBlock(s.continuing, ctx)}` : ""}}`;
      return `loop ${emitLoopBody(s.body, s.continuing, ctx)}`;
    case "BreakStmt":
      return "break;";
    case "BreakIfStmt":
      return `break if ${emitExpr(s.condition, ctx)};`;
    case "ContinueStmt":
      return "continue;";
    case "DiscardStmt":
      return "discard;";
    case "AssignStmt":
      return `${emitExpr(s.left, ctx)}${ctx.min ? s.op : ` ${s.op} `}${s.right ? emitExpr(s.right, ctx) : ""};`;
    case "ExprStmt":
      return `${emitExpr(s.expr, ctx)};`;
    case "SwitchStmt":
      if (ctx.min) return `switch ${emitExpr(s.selector, ctx)}{${s.cases.map((c) => emitSwitchCase(c, ctx)).join("")}}`;
      return `switch ${emitExpr(s.selector, ctx)} {\n${s.cases.map((c) => pad(ctx, 1) + emitSwitchCase(c, { ...ctx, level: ctx.level + 1 })).join("\n")}\n${pad(ctx, 0)}}`;
    case "VarDecl":
      return `${emitVar(s, ctx)};`;
    case "LexicalDecl":
      return `${s.isConst ? "const" : "let"} ${s.name}${s.type ? `${ctx.min ? ":" : ": "}${emitType(s.type, ctx)}` : ""}${ctx.min ? "=" : " = "}${emitExpr(s.init, ctx)};`;
    case "ConstAssertDecl":
      return `const_assert ${emitExpr(s.condition, ctx)};`;
  }
}

function emitForPart(s: Stmt, ctx: Ctx): string {
  const out = emitStmt(s, { ...ctx, min: true });
  return out.endsWith(";") ? out.slice(0, -1) : out;
}

function emitVar(v: Extract<Stmt | Decl, { kind: "VarDecl" }>, ctx: Ctx): string {
  const space = v.addressSpace ? `<${v.addressSpace}${v.accessMode ? `${ctx.min ? "," : ", "}${v.accessMode}` : ""}>` : "";
  return `var${space} ${v.name}${v.type ? `${ctx.min ? ":" : ": "}${emitType(v.type, ctx)}` : ""}${v.init ? `${ctx.min ? "=" : " = "}${emitExpr(v.init, ctx)}` : ""}`;
}

function emitLoopBody(body: BlockStmt, continuing: BlockStmt | undefined, ctx: Ctx): string {
  const statements = [...body.statements.map((s) => emitStmt(s, { ...ctx, level: ctx.level + 1 }))];
  if (continuing) statements.push(`continuing ${emitBlock(continuing, { ...ctx, level: ctx.level + 1 })}`);
  if (statements.length === 0) return "{}";
  return `{\n${statements.map((s) => pad(ctx, 1) + s).join("\n")}\n${pad(ctx, 0)}}`;
}

function emitSwitchCase(c: SwitchCaseClause, ctx: Ctx): string {
  const selectors = c.selectors.map((s) => emitExpr(s, ctx));
  let head: string;
  if (c.isDefault && c.defaultFirst) head = ["default", ...selectors].join(ctx.min ? "," : ", ");
  else if (c.isDefault) head = `case ${[...selectors, "default"].join(ctx.min ? "," : ", ")}`;
  else head = `case ${selectors.join(ctx.min ? "," : ", ")}`;
  if (ctx.min) return `${head}:${emitBlock(c.body, ctx)}`;
  return `${head}: ${emitBlock(c.body, ctx)}`;
}

function emitExpr(e: Expr, ctx: Ctx, parentPrec = 0, right = false): string {
  switch (e.kind) {
    case "IdentExpr":
      return e.name;
    case "LiteralExpr":
      return e.value;
    case "ParenExpr": {
      const inner = emitExpr(e.expr, ctx, ctx.preserveParens ? 0 : parentPrec, right);
      return ctx.preserveParens ? `(${inner})` : inner;
    }
    case "UnaryExpr": {
      const operand = emitExpr(e.operand, ctx, PREFIX_PREC);
      const needsSeparator = (e.op === "-" && operand.startsWith("-")) || (e.op === "&" && operand.startsWith("&"));
      const out = `${e.op}${needsSeparator ? " " : ""}${operand}`;
      return PREFIX_PREC < parentPrec ? `(${out})` : out;
    }
    case "BinaryExpr": {
      const prec = EXPR_PRECEDENCE.get(e.op) ?? 0;
      const left = emitExpr(e.left, ctx, prec, false);
      const rightText = emitExpr(e.right, ctx, prec + (isAssociative(e.op) ? 0 : 1), true);
      const op = ctx.min ? e.op : ` ${e.op} `;
      const out = `${left}${op}${rightText}`;
      return prec < parentPrec ? `(${out})` : out;
    }
    case "CallExpr": {
      const callee = e.callee.kind === "IdentExpr" ? e.callee.name : emitExpr(e.callee, ctx, POSTFIX_PREC);
      return `${callee}(${e.args.map((a) => emitExpr(a, ctx)).join(ctx.min ? "," : ", ")})`;
    }
    case "IndexExpr":
      return `${emitExpr(e.expr, ctx, POSTFIX_PREC)}[${emitExpr(e.index, ctx)}]`;
    case "MemberExpr":
      return `${emitExpr(e.expr, ctx, POSTFIX_PREC)}.${e.member}`;
    case "ConstructExpr":
      return `${emitType(e.type, ctx)}(${e.args.map((a) => emitExpr(a, ctx)).join(ctx.min ? "," : ", ")})`;
    case "BitcastExpr":
      return `bitcast<${emitType(e.type, ctx)}>(${emitExpr(e.expr, ctx)})`;
  }
}

function isAssociative(op: string): boolean {
  return op === "&" || op === "|" || op === "^" || op === "&&" || op === "||";
}

function pad(ctx: Ctx, extra: number): string {
  return ctx.indent.repeat(ctx.level + extra);
}
