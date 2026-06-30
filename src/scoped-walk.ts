import type { Expr, Parameter, Stmt, TypeNode } from "./ast.js";
import { createAstScopeResolver } from "./internal/ast-scope-resolver.js";
import type { AstScopeReason } from "./ast-schema.js";
import { bindingOf, referenceOf } from "./ast-query.js";
import {
  type AstNode,
  type ImmutableWalkContext,
  type WalkContext,
  type WalkEdgeContext,
  type WalkVisitor,
} from "./walk.js";

/** Reason a scoped walk created a new lexical scope. */
export type ScopeReason = AstScopeReason;

/**
 * Hooks used by {@link createScopedWalkVisitor} to manage caller-defined
 * lexical scope state.
 */
export interface LexicalScopeHooks<S> {
  /** Create a child lexical scope for a WGSL scope boundary. */
  createChildScope(
    parent: S,
    reason: ScopeReason,
    node: AstNode,
    ctx: ImmutableWalkContext<AstNode, S> | WalkEdgeContext<S>,
  ): S;
  /** Declare a binding node in the active lexical scope. */
  declare?(node: Stmt | Parameter, scope: S): void;
  /** Observe a value or type reference in the active lexical scope. */
  onReference?(
    node: Expr | TypeNode,
    scope: S,
    ctx: WalkContext<AstNode, S>,
  ): void;
}

/**
 * Optional structural visitor callbacks layered on top of scoped traversal.
 *
 * Use these when you need the scope-aware behavior from
 * {@link createScopedWalkVisitor} but also want to inspect, transform, or
 * override traversal for specific nodes or edges.
 */
export interface ScopedWalkOverrides<S> {
  /** Called before the scoped visitor performs reference handling. */
  enter?: WalkVisitor<S>["enter"];
  /** Called after the scoped visitor performs declaration handling. */
  leave?: WalkVisitor<S>["leave"];
  /** Override or post-process the lexical scope selected for a node. */
  scope?: (
    node: AstNode,
    ctx: ImmutableWalkContext<AstNode, S>,
    scope: S,
  ) => S | void;
  /** Override or post-process the lexical scope selected for a child edge. */
  edge?: (ctx: WalkEdgeContext<S>, scope: S) => S | void;
}

/** Options controlling lexical scope creation during scoped traversal. */
export interface ScopedWalkOptions {
  /** Whether a root BlockStmt introduces a block scope. Defaults to true. */
  scopeRootBlock?: boolean;
}

/** A small lexical-scope binding table shared by scoped AST traversal passes. */
export class ScopedBindings<T> {
  private readonly bindings = new Map<string, T>();

  constructor(readonly parent?: ScopedBindings<T>) {}

  child(): ScopedBindings<T> {
    return new ScopedBindings(this);
  }

  set(name: string, value: T): void {
    this.bindings.set(name, value);
  }

  hasLocal(name: string): boolean {
    return this.bindings.has(name);
  }

  lookup(name: string): T | undefined {
    if (this.bindings.has(name)) return this.bindings.get(name);
    return this.parent?.lookup(name);
  }
}

/**
 * Create a {@link WalkVisitor} that tracks WGSL lexical scope boundaries.
 *
 * The visitor uses AST schema scope metadata to call `createChildScope`, calls
 * `declare` when bindings become visible, and calls `onReference` for value and
 * type references. It is a lighter-weight alternative to
 * {@link createSemanticWalkVisitor} when expression-context propagation is not
 * required.
 */
export function createScopedWalkVisitor<S>(
  hooks: LexicalScopeHooks<S>,
  overrides: ScopedWalkOverrides<S> = {},
  options: ScopedWalkOptions = {},
): WalkVisitor<S> {
  const resolver = createAstScopeResolver<S>(
    {
      createChildScope: hooks.createChildScope,
    },
    options,
  );

  return {
    enter(node, ctx) {
      overrides.enter?.(node as never, ctx as never);
      if (hooks.onReference && referenceOf(node)) {
        hooks.onReference(
          node as Expr | TypeNode,
          ctx.scope,
          ctx as WalkContext<AstNode, S>,
        );
      }
    },
    scope(node, ctx) {
      const scoped = resolver.scopeForNode(
        node,
        ctx as ImmutableWalkContext<AstNode, S>,
      );
      return (
        overrides.scope?.(
          node,
          ctx as ImmutableWalkContext<AstNode, S>,
          scoped,
        ) ?? scoped
      );
    },
    edge(ctx) {
      const resolved = resolver.scopeForEdge(ctx);
      if (resolved.spec?.declare === "params" && hasParams(ctx.parent)) {
        for (const param of ctx.parent.params)
          hooks.declare?.(param, resolved.scope);
      }
      return overrides.edge?.(ctx, resolved.scope) ?? resolved.scope;
    },
    leave(node, ctx) {
      const binding = bindingOf(node);
      if (ctx.role === "stmt" && binding && binding.namespace === "value")
        hooks.declare?.(node as Stmt, ctx.scope);
      overrides.leave?.(node as never, ctx as never);
    },
  };
}

function hasParams(node: AstNode): node is AstNode & { params: Parameter[] } {
  return Array.isArray((node as { params?: unknown }).params);
}
