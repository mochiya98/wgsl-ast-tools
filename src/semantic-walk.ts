import { createAstScopeResolver } from "./internal/ast-scope-resolver.js";
import {
  type AstChildSpec,
  type AstExpressionContext,
  type AstScopeReason,
} from "./ast-schema.js";
import {
  bindingOf,
  referenceOf,
  type AstBinding,
  type AstReference,
} from "./ast-query.js";
import type {
  AstNode,
  ImmutableWalkContext,
  WalkContext,
  WalkEdgeContext,
  WalkVisitor,
} from "./walk.js";

/**
 * Expression evaluation context propagated by {@link createSemanticWalkVisitor}.
 *
 * The context distinguishes ordinary value positions, call callee positions,
 * and storage-reference positions such as the left side of an assignment.
 */
export type SemanticExpressionContext = AstExpressionContext;

/** Reason a semantic walk created or entered a lexical scope. */
export type SemanticScopeReason = AstScopeReason;

/**
 * Scope payload carried by the semantic walker.
 *
 * `lexical` is user-defined state for symbol-table or analysis data, while
 * `exprContext` is the semantic expression context for the current edge.
 */
export interface SemanticWalkScope<S = undefined> {
  /** User-defined lexical scope state. */
  readonly lexical: S;
  /** Expression context active for the node or edge being visited. */
  readonly exprContext: SemanticExpressionContext;
}

/**
 * Callback context supplied by semantic walk hooks.
 *
 * This wraps the structural {@link WalkContext} or {@link WalkEdgeContext} with
 * the current lexical scope and expression context used for semantic analysis.
 */
export interface SemanticWalkContext<S = undefined> {
  /** AST node associated with this semantic event. */
  readonly node: AstNode;
  /** Parent node, when the event is not for the traversal root. */
  readonly parent?: AstNode;
  /** Parent field through which the node was reached, when available. */
  readonly field?: string;
  /** Array index within the parent field, when the child is stored in an array. */
  readonly index?: number;
  /** Traversal depth of the associated node. */
  readonly depth: number;
  /** User-defined lexical scope state active for this event. */
  readonly lexical: S;
  /** Expression context active for this event. */
  readonly exprContext: SemanticExpressionContext;
  /** Underlying structural walk context that produced this semantic event. */
  readonly structural:
    | ImmutableWalkContext<AstNode, SemanticWalkScope<S>>
    | WalkContext<AstNode, SemanticWalkScope<S>>
    | WalkEdgeContext<SemanticWalkScope<S>>;
}

/**
 * Hooks used to observe bindings, references, lexical scopes, and expression
 * contexts during semantic traversal.
 */
export interface SemanticWalkHooks<S = undefined> {
  /**
   * Create user-defined lexical state for a child scope.
   *
   * Returning `undefined` reuses the parent lexical scope.
   */
  createChildScope?(
    parent: S,
    reason: SemanticScopeReason,
    node: AstNode,
    ctx: SemanticWalkContext<S>,
  ): S;
  /** Called when a binding node is entered. */
  onBinding?(binding: AstBinding, ctx: SemanticWalkContext<S>): void;
  /** Called when a reference node is entered. */
  onReference?(ref: AstReference, ctx: SemanticWalkContext<S>): void;
  /** Called immediately after a lexical scope is created or entered. */
  onScopeEnter?(
    scope: S,
    reason: SemanticScopeReason,
    node: AstNode,
    ctx: SemanticWalkContext<S>,
  ): void;
  /** Called when traversal leaves a node that introduced a lexical scope. */
  onScopeLeave?(
    scope: S,
    reason: SemanticScopeReason,
    node: AstNode,
    ctx: SemanticWalkContext<S>,
  ): void;
  /**
   * Override the expression context for a parent-to-child edge.
   *
   * Returning `undefined` uses {@link deriveExpressionContext} with the edge
   * metadata from the AST schema.
   */
  expressionContext?(
    edge: WalkEdgeContext<SemanticWalkScope<S>>,
    parentContext: SemanticExpressionContext,
  ): SemanticExpressionContext | void;
}

/** Options controlling semantic scope creation. */
export interface SemanticWalkOptions {
  /** Whether a root BlockStmt introduces a block scope. Defaults to true. */
  scopeRootBlock?: boolean;
}

/** Create the initial semantic scope value passed to {@link walk}. */
export function semanticRootScope<S>(
  lexical: S,
  exprContext: SemanticExpressionContext = "value",
): SemanticWalkScope<S> {
  return { lexical, exprContext };
}

/**
 * Derive a child expression context from AST schema edge metadata.
 *
 * Explicit edge roles take precedence. Storage-reference context propagates
 * only through edges marked as storage-reference-preserving by the schema.
 */
export function deriveExpressionContext(
  edge: Pick<
    AstChildSpec,
    "exprRole" | "propagatesStorageReference" | "storageReferencePropagation"
  >,
  parentContext: SemanticExpressionContext,
): SemanticExpressionContext {
  if (edge.exprRole) return edge.exprRole;
  if (parentContext === "storageReference" && edge.propagatesStorageReference) {
    return edge.storageReferencePropagation ?? "storageReference";
  }
  return "value";
}

/**
 * Create a {@link WalkVisitor} that adds WGSL-aware semantic events to a
 * structural walk.
 *
 * The visitor derives lexical scopes from the AST schema, reports bindings and
 * references through {@link bindingOf} and {@link referenceOf}, and propagates
 * expression context across child edges. Pass the returned visitor to
 * {@link walk} with {@link semanticRootScope} as the initial scope.
 */
export function createSemanticWalkVisitor<S = undefined>(
  hooks: SemanticWalkHooks<S> = {},
  options: SemanticWalkOptions = {},
): WalkVisitor<SemanticWalkScope<S>> {
  const enteredScopes = new WeakMap<
    object,
    { scope: S; reason: SemanticScopeReason }
  >();

  const makeContext = (
    node: AstNode,
    ctx:
      | ImmutableWalkContext<AstNode, SemanticWalkScope<S>>
      | WalkContext<AstNode, SemanticWalkScope<S>>
      | WalkEdgeContext<SemanticWalkScope<S>>,
    lexical = ctx.scope.lexical,
    exprContext = ctx.scope.exprContext,
  ): SemanticWalkContext<S> => {
    const semantic: SemanticWalkContext<S> = {
      node,
      depth: ctx.depth,
      lexical,
      exprContext,
      structural: ctx,
    };
    if (ctx.parent !== undefined)
      (semantic as { parent?: AstNode }).parent = ctx.parent;
    if (ctx.field !== undefined)
      (semantic as { field?: string }).field = ctx.field;
    if (ctx.index !== undefined)
      (semantic as { index?: number }).index = ctx.index;
    return semantic;
  };

  const createScope = (
    parent: SemanticWalkScope<S>,
    reason: SemanticScopeReason,
    node: AstNode,
    ctx:
      | ImmutableWalkContext<AstNode, SemanticWalkScope<S>>
      | WalkEdgeContext<SemanticWalkScope<S>>,
  ): SemanticWalkScope<S> => {
    const lexical =
      hooks.createChildScope?.(
        parent.lexical,
        reason,
        node,
        makeContext(node, ctx),
      ) ?? parent.lexical;
    hooks.onScopeEnter?.(
      lexical,
      reason,
      node,
      makeContext(node, ctx, lexical, "value"),
    );
    enteredScopes.set(node, { scope: lexical, reason });
    return { lexical, exprContext: "value" };
  };

  const resolver = createAstScopeResolver<SemanticWalkScope<S>>(
    { createChildScope: createScope },
    options,
  );

  return {
    enter(node, ctx) {
      const binding = bindingOf(node);
      if (binding)
        hooks.onBinding?.(
          binding,
          makeContext(node, ctx as WalkContext<AstNode, SemanticWalkScope<S>>),
        );
      const ref = referenceOf(node);
      if (ref)
        hooks.onReference?.(
          ref,
          makeContext(node, ctx as WalkContext<AstNode, SemanticWalkScope<S>>),
        );
    },
    scope(node, ctx) {
      return resolver.scopeForNode(
        node,
        ctx as ImmutableWalkContext<AstNode, SemanticWalkScope<S>>,
      );
    },
    edge(ctx) {
      const resolved = resolver.scopeForEdge(ctx);
      const exprContext =
        hooks.expressionContext?.(ctx, ctx.scope.exprContext) ??
        deriveExpressionContext(ctx.edgeMeta, ctx.scope.exprContext);
      return { ...resolved.scope, exprContext };
    },
    leave(node, ctx) {
      const entered = enteredScopes.get(node);
      if (entered)
        hooks.onScopeLeave?.(
          entered.scope,
          entered.reason,
          node,
          makeContext(
            node,
            ctx as WalkContext<AstNode, SemanticWalkScope<S>>,
            entered.scope,
          ),
        );
    },
  };
}
