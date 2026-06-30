import {
  astScopeEdgeSpec,
  astScopeNodeSpec,
  type AstScopeReason,
  type AstScopeSpec,
} from "../ast-schema.js";
import type {
  AstNode,
  ImmutableWalkContext,
  WalkEdgeContext,
} from "../walk.js";

export interface ScopeResolverHooks<S> {
  createChildScope(
    parent: S,
    reason: AstScopeReason,
    node: AstNode,
    ctx: ImmutableWalkContext<AstNode, S> | WalkEdgeContext<S>,
  ): S;
}

export interface ScopeResolverOptions {
  scopeRootBlock?: boolean;
}

export interface EdgeScopeResolution<S> {
  scope: S;
  spec?: AstScopeSpec;
}

export interface AstScopeResolver<S> {
  scopeForNode(node: AstNode, ctx: ImmutableWalkContext<AstNode, S>): S;
  scopeForEdge(ctx: WalkEdgeContext<S>): EdgeScopeResolution<S>;
}

export function createAstScopeResolver<S>(
  hooks: ScopeResolverHooks<S>,
  options: ScopeResolverOptions = {},
): AstScopeResolver<S> {
  const cachedEdgeScopes = new WeakMap<object, Map<string, S>>();
  const scopeRootBlock = options.scopeRootBlock ?? true;

  const createScope = (
    parent: S,
    reason: AstScopeReason,
    node: AstNode,
    ctx: ImmutableWalkContext<AstNode, S> | WalkEdgeContext<S>,
  ): S => hooks.createChildScope(parent, reason, node, ctx);

  const scopeForNode = (
    node: AstNode,
    ctx: ImmutableWalkContext<AstNode, S>,
  ): S => {
    const spec = astScopeNodeSpec(node.kind);
    if (!spec) return ctx.scope;
    if (spec.kind === "block") {
      if (
        ctx.parent &&
        ctx.field &&
        astScopeEdgeSpec(ctx.parent.kind, ctx.field, node.kind)
      )
        return ctx.scope;
      if (ctx.role === "root" && !scopeRootBlock) return ctx.scope;
    }
    return createScope(ctx.scope, spec.kind, node, ctx);
  };

  const scopeForEdge = (ctx: WalkEdgeContext<S>): EdgeScopeResolution<S> => {
    const spec = astScopeEdgeSpec(ctx.parent.kind, ctx.field, ctx.child.kind);
    if (!spec) return { scope: ctx.childScope };
    const base = spec.parentScopeFrom
      ? (scopeForSiblingEdge(ctx, spec.parentScopeFrom) ?? ctx.childScope)
      : ctx.childScope;
    const scoped = createScope(base, spec.kind, ctx.child, ctx);
    if (ctx.index === undefined)
      rememberEdgeScope(ctx.parent, ctx.field, scoped);
    return { scope: scoped, spec };
  };

  function scopeForSiblingEdge(
    ctx: WalkEdgeContext<S>,
    field: string,
  ): S | undefined {
    const cached = cachedEdgeScopes.get(ctx.parent)?.get(field);
    if (cached) return cached;

    const sibling = (ctx.parent as unknown as Record<string, unknown>)[field];
    if (!isAstNodeLike(sibling)) return undefined;
    const spec = astScopeEdgeSpec(ctx.parent.kind, field, sibling.kind);
    if (!spec) return undefined;
    const base = spec.parentScopeFrom
      ? (scopeForSiblingEdge(ctx, spec.parentScopeFrom) ?? ctx.childScope)
      : ctx.childScope;
    const scoped = createScope(
      base,
      spec.kind,
      sibling as AstNode,
      {
        ...ctx,
        field,
        child: sibling,
        index: undefined,
      } as unknown as WalkEdgeContext<S>,
    );
    rememberEdgeScope(ctx.parent, field, scoped);
    return scoped;
  }

  function rememberEdgeScope(parent: AstNode, field: string, scope: S): void {
    let parentScopes = cachedEdgeScopes.get(parent);
    if (!parentScopes) {
      parentScopes = new Map();
      cachedEdgeScopes.set(parent, parentScopes);
    }
    parentScopes.set(field, scope);
  }

  return { scopeForNode, scopeForEdge };
}

function isAstNodeLike(value: unknown): value is { kind: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { kind?: unknown }).kind === "string"
  );
}
