import type {
  BlockStmt,
  Decl,
  Expr,
  FunctionDecl,
  Module,
  Parameter,
  Stmt,
} from "../ast.js";
import {
  isRemovableTopLevelDeclKind,
  type AstBinding,
  type AstReference,
} from "../ast-query.js";
import {
  createSemanticWalkVisitor,
  semanticRootScope,
  type SemanticScopeReason,
  type SemanticWalkContext,
  type SemanticWalkScope,
} from "../semantic-walk.js";
import { ScopedBindings } from "../scoped-walk.js";
import {
  isDeclNode,
  isStmtNode,
  type AstNode,
  type ImmutableWalkContext,
  type WalkContext,
  type WalkVisitor,
  walk,
} from "../walk.js";

export interface RemoveUnusedOptions {
  /** Remove unreferenced top-level declarations when an entry point is present. */
  pruneTopLevel?: boolean;
  /** Remove unreferenced local lexical declarations inside functions and blocks. */
  pruneLocals?: boolean;
  /**
   * Remove unreferenced local lexical declarations in a function body's root block.
   *
   * Token-fallback statement-list fragments use this to preserve root-scope
   * bindings that may be referenced by neighboring, unparsed fallback fragments
   * while still pruning declarations inside nested closed block scopes.
   */
  pruneRootLocals?: boolean;
  /** Control whether `const_assert` declarations/statements are removed. */
  removeConstAssert?: "none" | "localsOnly" | "all";
  /**
   * Block scopes that may be continued or referenced by unparsed neighboring
   * source fragments. Local declarations in these blocks are preserved, while
   * nested closed block scopes may still be pruned.
   */
  openScopes?: WeakSet<BlockStmt>;
}

interface NormalizedRemoveUnusedOptions {
  pruneTopLevel: boolean;
  pruneLocals: boolean;
  pruneRootLocals: boolean;
  removeConstAssert: "none" | "localsOnly" | "all";
  openScopes: WeakSet<BlockStmt> | undefined;
}

interface DceNode {
  readonly target: Decl | Stmt;
  readonly deps: Set<DceNode>;
}

type DceBindingState =
  | { kind: "tracked"; node: DceNode }
  | { kind: "untracked" };

class DceScope extends ScopedBindings<DceBindingState> {
  child(): DceScope {
    return new DceScope(this);
  }

  declareTracked(name: string, node: DceNode): void {
    this.set(name, { kind: "tracked", node });
  }

  declareUntracked(name: string): void {
    this.set(name, { kind: "untracked" });
  }
}

class DceGraph {
  readonly nodes: DceNode[] = [];
  readonly roots = new Set<DceNode>();
  readonly nodeByTarget = new WeakMap<object, DceNode>();

  create(target: Decl | Stmt): DceNode {
    const node: DceNode = { target, deps: new Set() };
    this.nodes.push(node);
    this.nodeByTarget.set(target, node);
    return node;
  }

  addDependency(owner: DceNode | undefined, dep: DceNode): void {
    if (owner) owner.deps.add(dep);
    else this.roots.add(dep);
  }

  markRoot(node: DceNode): void {
    this.roots.add(node);
  }

  reachable(): Set<DceNode> {
    const reachable = new Set<DceNode>();
    const stack = [...this.roots];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (reachable.has(node)) continue;
      reachable.add(node);
      for (const dep of node.deps) stack.push(dep);
    }
    return reachable;
  }
}

interface DceSemanticScope {
  bindings: DceScope;
  owner: DceNode | undefined;
  allowLocalPruning: boolean;
  localScopeDepth: number;
}

export function removeUnusedModule(
  ast: Module,
  options: RemoveUnusedOptions = {},
): number {
  const normalized = normalizeRemoveUnusedOptions(options);
  const graph = new DceGraph();
  const globals = new DceBindingCollector(ast, normalized, graph).collect();
  new DceDependencyCollector(ast, normalized, graph, globals).collect();
  return new DcePruner(ast, normalized, graph, graph.reachable()).prune();
}

function normalizeRemoveUnusedOptions(
  options: RemoveUnusedOptions,
): NormalizedRemoveUnusedOptions {
  return {
    pruneTopLevel: options.pruneTopLevel ?? true,
    pruneLocals: options.pruneLocals ?? true,
    pruneRootLocals: options.pruneRootLocals ?? true,
    removeConstAssert: options.removeConstAssert ?? "all",
    openScopes: options.openScopes,
  };
}

class DceBindingCollector {
  constructor(
    private readonly ast: Module,
    private readonly options: NormalizedRemoveUnusedOptions,
    private readonly graph: DceGraph,
  ) {}

  collect(): Map<string, DceBindingState> {
    const globals = new Map<string, DceBindingState>();
    const hasEntryPoint = this.ast.declarations.some(isEntryPointFunction);
    const preserveTopLevel = !this.options.pruneTopLevel || !hasEntryPoint;

    for (const decl of this.ast.declarations) {
      if (!hasDeclName(decl)) continue;
      const node = isPotentiallyRemovableTopLevelDecl(decl, this.options)
        ? this.graph.create(decl)
        : undefined;
      const binding: DceBindingState = node
        ? { kind: "tracked", node }
        : { kind: "untracked" };
      globals.set(decl.name, binding);

      if (node && (preserveTopLevel || isExternalRootDecl(decl))) {
        this.graph.markRoot(node);
      }
    }
    return globals;
  }
}

class DceDependencyCollector {
  constructor(
    private readonly ast: Module,
    private readonly options: NormalizedRemoveUnusedOptions,
    private readonly graph: DceGraph,
    private readonly globals: ReadonlyMap<string, DceBindingState>,
  ) {}

  collect(): void {
    for (const decl of this.ast.declarations) this.collectTopLevelDecl(decl);
  }

  private collectTopLevelDecl(decl: Decl): void {
    if (
      decl.kind === "EnableDecl" ||
      decl.kind === "DiagnosticDecl" ||
      decl.kind === "ConstAssertDecl"
    )
      return;

    const owner = this.graph.nodeByTarget.get(decl);
    const rootScope: DceSemanticScope = {
      bindings: new DceScope(),
      owner,
      allowLocalPruning:
        decl.kind === "FunctionDecl"
          ? this.canPruneLocalsInFunction(decl)
          : false,
      localScopeDepth: 0,
    };

    const visitor = this.createVisitor();
    walk(decl, visitor, { scope: semanticRootScope(rootScope) });
  }

  private createVisitor(): WalkVisitor<SemanticWalkScope<DceSemanticScope>> {
    const semantic = createSemanticWalkVisitor<DceSemanticScope>({
      createChildScope: (scope, reason, node, ctx) =>
        this.createChildSemanticScope(scope, reason, node, ctx),
      onBinding: (binding, ctx) => this.onBinding(binding, ctx),
      onReference: (ref, ctx) => this.onReference(ref, ctx),
    });

    return {
      enter: (node, ctx) => {
        if (node.kind === "ConstAssertDecl") {
          // Compile-time assertions are removed and should not keep their inputs alive.
          ctx.skip();
          return;
        }
        semantic.enter?.(node as never, ctx as never);
      },
      scope: (node, ctx) => {
        const scoped = semantic.scope?.(node, ctx) ?? ctx.scope;
        if (node.kind === "LexicalDecl") {
          const lexical = scoped.lexical;
          const removable = this.canPruneLocalLexicalDecl(lexical, node);
          const localOwner = removable ? this.graph.create(node) : undefined;
          return localOwner
            ? { ...scoped, lexical: { ...lexical, owner: localOwner } }
            : scoped;
        }
        return scoped;
      },
      edge: (ctx) => semantic.edge?.(ctx),
      leave: (node, ctx) => {
        if (
          ctx.role === "stmt" &&
          (node.kind === "VarDecl" || node.kind === "LexicalDecl")
        ) {
          this.declareLocalStatementBinding(node, ctx.scope.lexical.bindings);
        }
        semantic.leave?.(node as never, ctx as never);
      },
    };
  }

  private createChildSemanticScope(
    scope: DceSemanticScope,
    reason: SemanticScopeReason,
    node: AstNode,
    ctx: SemanticWalkContext<DceSemanticScope>,
  ): DceSemanticScope {
    if (reason === "attribute") return { ...scope, bindings: new DceScope() };

    const childBindings = scope.bindings.child();
    if (reason === "functionBody" && hasParams(ctx.parent)) {
      for (const param of ctx.parent.params)
        childBindings.declareUntracked(param.name);
    }

    if (reason === "loopBody" && node.kind === "BlockStmt") {
      const preserveLoopBodyLocals = this.isOpenScope(node);
      return {
        ...scope,
        bindings: childBindings,
        allowLocalPruning: preserveLoopBodyLocals
          ? false
          : scope.allowLocalPruning,
        localScopeDepth: scope.localScopeDepth + 1,
      };
    }

    if (reason === "loopContinuing" || reason === "for") {
      return {
        ...scope,
        bindings: childBindings,
        localScopeDepth: scope.localScopeDepth + 1,
      };
    }

    return {
      ...scope,
      bindings: childBindings,
      localScopeDepth: scope.localScopeDepth + (ctx.depth === 0 ? 0 : 1),
    };
  }

  private onBinding(
    binding: AstBinding,
    ctx: SemanticWalkContext<DceSemanticScope>,
  ): void {
    if (binding.namespace !== "value") return;
    if (
      ctx.parent?.kind === "FunctionDecl" &&
      binding.node.kind === "Parameter"
    )
      return;
    if (ctx.structural.role === "stmt") return;
  }

  private onReference(
    ref: AstReference,
    ctx: SemanticWalkContext<DceSemanticScope>,
  ): void {
    if (ref.namespace === "value")
      this.addValueReference(ref.name, ctx.lexical.bindings, ctx.lexical.owner);
    else this.addGlobalNameReference(ref.name, ctx.lexical.owner);
  }

  private declareLocalStatementBinding(
    node: Extract<Stmt, { kind: "VarDecl" | "LexicalDecl" }>,
    scope: DceScope,
  ): void {
    if (node.kind === "VarDecl") {
      scope.declareUntracked(node.name);
      return;
    }

    const localNode = this.graph.nodeByTarget.get(node);
    if (localNode) scope.declareTracked(node.name, localNode);
    else scope.declareUntracked(node.name);
  }

  private addValueReference(
    name: string,
    scope: DceScope,
    owner: DceNode | undefined,
  ): void {
    const local = scope.lookup(name);
    if (local) {
      if (local.kind === "tracked") this.graph.addDependency(owner, local.node);
      return;
    }
    this.addGlobalNameReference(name, owner);
  }

  private addGlobalNameReference(
    name: string,
    owner: DceNode | undefined,
  ): void {
    const binding = this.globals.get(name);
    if (binding?.kind === "tracked")
      this.graph.addDependency(owner, binding.node);
  }

  private canPruneLocalsInFunction(_fn: FunctionDecl): boolean {
    return this.options.pruneLocals;
  }

  private canPruneLocalLexicalDecl(
    scope: DceSemanticScope,
    decl: Extract<Stmt, { kind: "LexicalDecl" }>,
  ): boolean {
    if (!scope.allowLocalPruning) return false;
    if (!this.options.pruneRootLocals && scope.localScopeDepth === 0)
      return false;
    return isRemovableLocalLexicalDecl(decl);
  }

  private isOpenScope(block: BlockStmt): boolean {
    return this.options.openScopes?.has(block) === true;
  }
}

function hasParams(
  node: AstNode | undefined,
): node is AstNode & { params: Parameter[] } {
  return Array.isArray((node as { params?: unknown } | undefined)?.params);
}

class DcePruner {
  constructor(
    private readonly ast: Module,
    private readonly options: NormalizedRemoveUnusedOptions,
    private readonly graph: DceGraph,
    private readonly reachable: ReadonlySet<DceNode>,
  ) {}

  prune(): number {
    let removed = 0;
    walk(
      this.ast,
      {
        enter: (node, ctx) => {
          if (
            ctx.role === "decl" &&
            node.kind === "ConstAssertDecl" &&
            this.options.removeConstAssert === "all"
          ) {
            removed++;
            ctx.remove();
            return;
          }

          if (
            ((ctx.role === "decl" && isDeclNode(node)) ||
              (ctx.role === "stmt" && isStmtNode(node))) &&
            this.shouldRemoveUnreachable(node)
          ) {
            removed++;
            ctx.remove();
            return;
          }

          if (
            ctx.role === "stmt" &&
            node.kind === "ConstAssertDecl" &&
            ctx.scope.allowLocalPruning &&
            this.options.removeConstAssert !== "none"
          ) {
            removed++;
            ctx.remove();
          }
        },
        scope: (node, ctx) => {
          if (node.kind === "FunctionDecl") {
            return { allowLocalPruning: this.options.pruneLocals };
          }
          if (
            node.kind === "BlockStmt" &&
            ctx.parent?.kind === "LoopStmt" &&
            ctx.field === "body"
          ) {
            return {
              allowLocalPruning:
                ctx.scope.allowLocalPruning &&
                this.options.openScopes?.has(node) !== true,
            };
          }
          return ctx.scope;
        },
      },
      { scope: { allowLocalPruning: false } },
    );
    return removed;
  }

  private shouldRemoveUnreachable(node: Decl | Stmt): boolean {
    const graphNode = this.graph.nodeByTarget.get(node);
    return graphNode !== undefined && !this.reachable.has(graphNode);
  }
}

function hasDeclName(decl: Decl): decl is Extract<Decl, { name: string }> {
  return "name" in decl;
}

function isExternalRootDecl(decl: Decl): boolean {
  switch (decl.kind) {
    case "FunctionDecl":
      return isEntryPointFunction(decl);
    case "VarDecl":
      return decl.attributes.some(
        (attr) => attr.name === "group" || attr.name === "binding",
      );
    case "OverrideDecl":
      return true;
    default:
      return false;
  }
}

function isEntryPointFunction(decl: Decl): decl is FunctionDecl {
  return (
    decl.kind === "FunctionDecl" &&
    decl.attributes.some(
      (attr) =>
        attr.name === "vertex" ||
        attr.name === "fragment" ||
        attr.name === "compute",
    )
  );
}

function isPotentiallyRemovableTopLevelDecl(
  decl: Decl,
  options: NormalizedRemoveUnusedOptions,
): boolean {
  return options.pruneTopLevel && isRemovableTopLevelDeclKind(decl.kind);
}

function isRemovableLocalLexicalDecl(
  decl: Extract<Stmt, { kind: "LexicalDecl" }>,
): boolean {
  return decl.isConst || isPureExpr(decl.init);
}

function isPureExpr(expr: Expr): boolean {
  let pure = true;
  walk(expr, {
    enter(current) {
      if (current.kind === "CallExpr") pure = false;
    },
  });
  return pure;
}
