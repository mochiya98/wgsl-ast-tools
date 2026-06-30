import type { BlockStmt, FunctionDecl, Module, Stmt } from "../ast.js";
import { bindingOf } from "../ast-query.js";
import { WGSL_KEYWORD_SET, TYPE_KEYWORD_SET } from "../internal/syntax.js";
import {
  createScopedWalkVisitor,
  ScopedBindings,
  type ScopeReason,
} from "../scoped-walk.js";
import { type AstNode, walk } from "../walk.js";
import type { MinifyPlan, RenameDecision } from "./types.js";

const RESERVED = new Set<string>([...WGSL_KEYWORD_SET, ...TYPE_KEYWORD_SET]);

const RESERVED_PREFIXES = ["mat2x", "mat3x", "mat4x", "texture_"];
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

  firstAvailable(
    scope: RenameScope,
    oldName: string,
    globalBlocked: ReadonlySet<string>,
  ): string {
    for (let i = 0; ; i++) {
      const candidate = this.candidate(i);
      if (isForbiddenGeneratedName(candidate, globalBlocked)) continue;
      if (scope.blocksGeneratedName(candidate, oldName)) continue;
      return candidate;
    }
  }
}

type RenameBindingState = { kind: "renamed"; name: string };

class RenameScope extends ScopedBindings<RenameBindingState> {
  readonly generated = new Set<string>();
  readonly originalBindings = new Set<string>();

  constructor(parent?: RenameScope, originalBindings: Iterable<string> = []) {
    super(parent);
    for (const name of originalBindings) this.originalBindings.add(name);
  }

  renamedName(name: string): string | undefined {
    return this.lookup(name)?.name;
  }

  blocksGeneratedName(candidate: string, oldName: string): boolean {
    if (this.generated.has(candidate)) return true;
    if (this.originalBindings.has(candidate) && candidate !== oldName)
      return true;
    return this.parent instanceof RenameScope
      ? this.parent.blocksGeneratedName(candidate, oldName)
      : false;
  }

  remember(oldName: string, newName: string): void {
    this.set(oldName, { kind: "renamed", name: newName });
    this.generated.add(newName);
  }
}

export function collectGlobalBlockedNames(ast: Module): Set<string> {
  const set = new Set<string>(RESERVED);
  for (const d of ast.declarations) if ("name" in d) set.add(d.name);
  walk(ast, {
    enter(node) {
      if (node.kind === "CallExpr" && node.callee.kind === "IdentExpr")
        set.add(node.callee.name);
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
    const scope = new RenameScope(
      undefined,
      this.fn.params.map((p) => p.name),
    );
    for (const p of this.fn.params) this.declare(p.name, p, scope, "function");

    walk(
      this.fn.body,
      createScopedWalkVisitor<RenameScope>(
        {
          createChildScope: (parent, reason, node) =>
            new RenameScope(parent, this.initialBindingsForScope(reason, node)),
          declare: (node, scope) => {
            const binding = bindingOf(node);
            if (
              binding?.namespace === "value" &&
              (node.kind === "VarDecl" || node.kind === "LexicalDecl")
            ) {
              this.declare(binding.name, node, scope, "block");
            }
          },
        },
        {
          enter: (node, ctx) => {
            if (node.kind !== "IdentExpr") return;
            const next = ctx.scope.renamedName(node.name);
            if (next) node.name = next;
          },
        },
        { scopeRootBlock: false },
      ),
      { scope },
    );
  }

  private initialBindingsForScope(
    reason: ScopeReason,
    node: AstNode,
  ): Iterable<string> {
    if (
      (reason === "block" ||
        reason === "loopBody" ||
        reason === "loopContinuing") &&
      node.kind === "BlockStmt"
    ) {
      return collectLocalBindingNames(node);
    }
    if (reason === "for" && node.kind === "ForStmt")
      return collectForBindingNames(node);
    return [];
  }

  private declare<T extends { name: string }>(
    oldName: string,
    decl: T,
    scope: RenameScope,
    renameScope: RenameDecision["scope"],
  ): void {
    if (oldName === "_" || scope.hasLocal(oldName)) return;

    const next = this.source.firstAvailable(scope, oldName, this.globalBlocked);
    scope.remember(oldName, next);
    if (next !== oldName) {
      this.plan.renames.push({
        scope: renameScope,
        functionName: this.fn.name,
        from: oldName,
        to: next,
      });
    }
    decl.name = next;
  }
}

function collectLocalBindingNames(block: BlockStmt): string[] {
  const names: string[] = [];
  for (const stmt of block.statements) {
    const binding = bindingOf(stmt);
    if (
      binding?.namespace === "value" &&
      (stmt.kind === "VarDecl" || stmt.kind === "LexicalDecl") &&
      binding.name !== "_"
    )
      names.push(binding.name);
  }
  return names;
}

function collectForBindingNames(
  stmt: Extract<Stmt, { kind: "ForStmt" }>,
): string[] {
  const names: string[] = [];
  if (stmt.init) {
    const binding = bindingOf(stmt.init);
    if (
      binding?.namespace === "value" &&
      (stmt.init.kind === "VarDecl" || stmt.init.kind === "LexicalDecl") &&
      binding.name !== "_"
    )
      names.push(binding.name);
  }
  return names;
}

function isForbiddenGeneratedName(
  candidate: string,
  globalBlocked: ReadonlySet<string>,
): boolean {
  return (
    globalBlocked.has(candidate) ||
    RESERVED_PREFIXES.some((prefix) => candidate.startsWith(prefix))
  );
}
