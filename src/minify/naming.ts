import type { Expr, FunctionDecl, Module, Stmt } from "../ast.js";
import { walkModule } from "../walk.js";
import type { MinifyPlan, RenameDecision } from "./types.js";

const RESERVED = new Set([
  "alias",
  "break",
  "case",
  "const",
  "const_assert",
  "continue",
  "continuing",
  "default",
  "diagnostic",
  "discard",
  "else",
  "enable",
  "false",
  "fn",
  "for",
  "if",
  "let",
  "loop",
  "override",
  "requires",
  "return",
  "struct",
  "switch",
  "true",
  "var",
  "while",
  "bitcast",
  "bool",
  "f16",
  "f32",
  "f64",
  "i32",
  "i64",
  "u32",
  "u64",
  "vec2",
  "vec3",
  "vec4",
  "array",
  "atomic",
  "ptr",
  "sampler",
  "sampler_comparison",
  "binding_array",
]);

const BUILTIN_PREFIXES = ["mat2x", "mat3x", "mat4x", "texture_"];
const FIRST_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const TAIL_ALPHABET = `${FIRST_ALPHABET}0123456789_`;

export class NameSource {
  candidate(index: number): string {
    if (index < FIRST_ALPHABET.length) return FIRST_ALPHABET[index]!;
    let n = index - FIRST_ALPHABET.length;
    let out = FIRST_ALPHABET[n % FIRST_ALPHABET.length]!;
    n = Math.floor(n / FIRST_ALPHABET.length);
    do {
      out += TAIL_ALPHABET[n % TAIL_ALPHABET.length]!;
      n = Math.floor(n / TAIL_ALPHABET.length);
    } while (n > 0);
    return out;
  }

  firstAvailable(scope: Scope, oldName: string, globalBlocked: ReadonlySet<string>): string {
    for (let i = 0; ; i++) {
      const candidate = this.candidate(i);
      if (isForbiddenGeneratedName(candidate, globalBlocked)) continue;
      if (scope.blocksGeneratedName(candidate, oldName)) continue;
      return candidate;
    }
  }
}

class Scope {
  readonly map = new Map<string, string>();
  readonly generated = new Set<string>();
  readonly originalBindings = new Set<string>();

  constructor(readonly parent?: Scope, originalBindings: Iterable<string> = []) {
    for (const name of originalBindings) this.originalBindings.add(name);
  }

  lookup(name: string): string | undefined {
    return this.map.get(name) ?? this.parent?.lookup(name);
  }

  blocksGeneratedName(candidate: string, oldName: string): boolean {
    if (this.generated.has(candidate)) return true;
    if (this.originalBindings.has(candidate) && candidate !== oldName) return true;
    return this.parent?.blocksGeneratedName(candidate, oldName) ?? false;
  }

  remember(oldName: string, newName: string): void {
    this.map.set(oldName, newName);
    this.generated.add(newName);
  }
}

export function collectGlobalBlockedNames(ast: Module): Set<string> {
  const set = new Set<string>(RESERVED);
  for (const d of ast.declarations) if ("name" in d) set.add(d.name);
  walkModule(ast, {
    enterExpr(expr) {
      if (expr.kind === "CallExpr" && expr.callee.kind === "IdentExpr") set.add(expr.callee.name);
    },
  });
  return set;
}

export function renameFunctionLocals(
  fn: FunctionDecl,
  source: NameSource,
  globalBlocked: ReadonlySet<string>,
  plan: MinifyPlan,
): void {
  new FunctionLocalRenamer(fn, source, globalBlocked, plan).rename();
}

class FunctionLocalRenamer {
  constructor(
    private readonly fn: FunctionDecl,
    private readonly source: NameSource,
    private readonly globalBlocked: ReadonlySet<string>,
    private readonly plan: MinifyPlan,
  ) {}

  rename(): void {
    const scope = new Scope(undefined, this.fn.params.map((p) => p.name));
    for (const p of this.fn.params) this.declare(p.name, p, scope, "function");
    this.renameBlock(this.fn.body, scope, false);
  }

  private renameBlock(
    block: Extract<Stmt, { kind: "BlockStmt" }>,
    parent: Scope,
    createScope = true,
  ): void {
    const scope = createScope ? new Scope(parent, collectLocalBindingNames(block)) : parent;
    for (const stmt of block.statements) this.renameStmt(stmt, scope);
  }

  private renameStmt(stmt: Stmt, scope: Scope): void {
    switch (stmt.kind) {
      case "BlockStmt":
        this.renameBlock(stmt, scope);
        break;
      case "ReturnStmt":
        if (stmt.value) renameExpr(stmt.value, scope);
        break;
      case "IfStmt":
        renameExpr(stmt.condition, scope);
        this.renameBlock(stmt.body, scope);
        if (stmt.else) this.renameElse(stmt.else, scope);
        break;
      case "ForStmt":
        this.renameForStmt(stmt, scope);
        break;
      case "WhileStmt":
        renameExpr(stmt.condition, scope);
        this.renameBlock(stmt.body, scope);
        break;
      case "LoopStmt":
        this.renameBlock(stmt.body, scope);
        if (stmt.continuing) this.renameBlock(stmt.continuing, scope);
        break;
      case "BreakIfStmt":
        renameExpr(stmt.condition, scope);
        break;
      case "AssignStmt":
        renameExpr(stmt.left, scope);
        if (stmt.right) renameExpr(stmt.right, scope);
        break;
      case "ExprStmt":
        renameExpr(stmt.expr, scope);
        break;
      case "SwitchStmt":
        this.renameSwitchStmt(stmt, scope);
        break;
      case "VarDecl":
        if (stmt.init) renameExpr(stmt.init, scope);
        this.declare(stmt.name, stmt, scope, "block");
        break;
      case "LexicalDecl":
        renameExpr(stmt.init, scope);
        this.declare(stmt.name, stmt, scope, "block");
        break;
      case "ConstAssertDecl":
        renameExpr(stmt.condition, scope);
        break;
      case "BreakStmt":
      case "ContinueStmt":
      case "DiscardStmt":
        break;
    }
  }

  private renameElse(stmt: Extract<Stmt, { kind: "BlockStmt" | "IfStmt" }>, scope: Scope): void {
    if (stmt.kind === "IfStmt") this.renameStmt(stmt, scope);
    else this.renameBlock(stmt, scope);
  }

  private renameForStmt(stmt: Extract<Stmt, { kind: "ForStmt" }>, scope: Scope): void {
    const forScope = new Scope(scope, collectForBindingNames(stmt));
    if (stmt.init) this.renameStmt(stmt.init, forScope);
    if (stmt.condition) renameExpr(stmt.condition, forScope);
    if (stmt.update) this.renameStmt(stmt.update, forScope);
    this.renameBlock(stmt.body, forScope);
  }

  private renameSwitchStmt(stmt: Extract<Stmt, { kind: "SwitchStmt" }>, scope: Scope): void {
    renameExpr(stmt.selector, scope);
    for (const c of stmt.cases) {
      for (const s of c.selectors) renameExpr(s, scope);
      this.renameBlock(c.body, scope);
    }
  }

  private declare<T extends { name: string }>(
    oldName: string,
    decl: T,
    scope: Scope,
    renameScope: RenameDecision["scope"],
  ): void {
    if (oldName === "_" || scope.map.has(oldName)) return;

    const next = this.source.firstAvailable(scope, oldName, this.globalBlocked);
    scope.remember(oldName, next);
    if (next !== oldName) {
      this.plan.renames.push({ scope: renameScope, functionName: this.fn.name, from: oldName, to: next });
    }
    decl.name = next;
  }
}

function collectLocalBindingNames(block: Extract<Stmt, { kind: "BlockStmt" }>): string[] {
  const names: string[] = [];
  for (const stmt of block.statements) {
    if ((stmt.kind === "VarDecl" || stmt.kind === "LexicalDecl") && stmt.name !== "_") names.push(stmt.name);
  }
  return names;
}

function collectForBindingNames(stmt: Extract<Stmt, { kind: "ForStmt" }>): string[] {
  const names: string[] = [];
  if (stmt.init && (stmt.init.kind === "VarDecl" || stmt.init.kind === "LexicalDecl") && stmt.init.name !== "_") names.push(stmt.init.name);
  return names;
}

function renameExpr(expr: Expr, scope: Scope): void {
  switch (expr.kind) {
    case "IdentExpr": {
      const next = scope.lookup(expr.name);
      if (next) expr.name = next;
      break;
    }
    case "LiteralExpr":
      break;
    case "ParenExpr":
      renameExpr(expr.expr, scope);
      break;
    case "UnaryExpr":
      renameExpr(expr.operand, scope);
      break;
    case "BinaryExpr":
      renameExpr(expr.left, scope);
      renameExpr(expr.right, scope);
      break;
    case "CallExpr":
      if (expr.callee.kind === "MemberExpr") renameExpr(expr.callee, scope);
      for (const a of expr.args) renameExpr(a, scope);
      break;
    case "IndexExpr":
      renameExpr(expr.expr, scope);
      renameExpr(expr.index, scope);
      break;
    case "MemberExpr":
      renameExpr(expr.expr, scope);
      break;
    case "ConstructExpr":
      for (const a of expr.args) renameExpr(a, scope);
      break;
    case "BitcastExpr":
      renameExpr(expr.expr, scope);
      break;
  }
}

function isForbiddenGeneratedName(candidate: string, globalBlocked: ReadonlySet<string>): boolean {
  return globalBlocked.has(candidate) || BUILTIN_PREFIXES.some((prefix) => candidate.startsWith(prefix));
}
