import type {
  Attribute,
  Decl,
  Expr,
  Module,
  Parameter,
  Stmt,
  StructMember,
  SwitchCaseClause,
  SwitchSelector,
  TypeNode,
} from "./ast.js";
import { AST_CHILDREN, astKindMatchesCategory, astKindPrimaryCategory, type AstChildSpec, type AstNodeCategory } from "./ast-schema.js";

/** Any node type accepted by {@link walk}. */
export type AstNode =
  | Module
  | Decl
  | Stmt
  | Expr
  | TypeNode
  | Attribute
  | Parameter
  | StructMember
  | SwitchCaseClause
  | SwitchSelector;

/** Role describing how a node is reached during traversal. */
export type WalkRole =
  | "root"
  | "decl"
  | "stmt"
  | "block"
  | "expr"
  | "callee"
  | "type"
  | "attribute"
  | "parameter"
  | "structMember"
  | "switchCase"
  | "switchSelector";

/**
 * Replacement type permitted for a root node passed to {@link walk}.
 *
 * The replacement preserves the original root category, for example a statement
 * root can only be replaced with another {@link Stmt}.
 */
export type WalkReplacement<N extends AstNode> =
  N extends Module ? Module :
  N extends Decl ? Decl :
  N extends Stmt ? Stmt :
  N extends Expr ? Expr :
  N extends TypeNode ? TypeNode :
  N extends Attribute ? Attribute :
  N extends Parameter ? Parameter :
  N extends StructMember ? StructMember :
  N extends SwitchCaseClause ? SwitchCaseClause :
  N extends SwitchSelector ? SwitchSelector :
  never;

/** Read-only callback context that cannot mutate traversal state. */
export interface ImmutableWalkContext<N extends AstNode = AstNode, S = undefined> {
  readonly parent?: AstNode;
  readonly role: WalkRole;
  readonly field?: string;
  readonly index?: number;
  readonly depth: number;
  readonly scope: S;
}

/** Callback context passed to {@link WalkVisitor.enter} and {@link WalkVisitor.leave}. */
export interface WalkContext<N extends AstNode = AstNode, S = undefined> extends ImmutableWalkContext<N, S> {
  /**
   * Suppress child traversal for the current node. The current node's `leave`
   * callback is still called unless traversal is stopped or the node is removed.
   */
  skip(): void;

  /**
   * Replace the current node. When called from `enter`, traversal continues into
   * the replacement node's children unless `skip()` or `stop()` is also called.
   * When called from `leave`, the replacement is applied after children have
   * already been processed.
   */
  replace(node: AstNode): void;

  /**
   * Remove the current node from an array child field or optional child field.
   * Removing the root or a required single child is invalid.
   */
  remove(): void;

  /**
   * Replace the current node with zero or more nodes in an array child field.
   * Splicing the root, optional children, or required single children is invalid.
   */
  splice(replacements: AstNode[]): void;

  /** Stop traversal after the current callback returns. */
  stop(): void;
}

/** Callback context passed to {@link WalkVisitor.edge} before a child node is visited. */
export interface WalkEdgeContext<S = undefined> extends WalkContext<AstNode, S> {
  /** The node that owns the child edge. */
  readonly parent: AstNode;
  /** The child node selected by this edge before it is visited. */
  readonly child: AstNode;
  /** Structural and semantic metadata for this child edge. */
  readonly spec: AstChildSpec;
  /** Alias for {@link WalkEdgeContext.spec}. */
  readonly edgeMeta: AstChildSpec;
  readonly role: Exclude<WalkRole, "root">;
  readonly field: string;
  readonly index?: number;
  /** Depth at which the child node will be visited. */
  readonly depth: number;
  /** Scope of the parent node. */
  readonly scope: S;
  /** Scope that will be passed to the child unless `edge` returns another one. */
  readonly childScope: S;
  /** Whether this edge can be removed from its parent. */
  readonly removable: boolean;
}

/** Visitor callbacks used by {@link walk} to inspect or transform an AST subtree. */
export interface WalkVisitor<S = undefined> {
  enter?: <N extends AstNode>(
    node: N,
    ctx: WalkContext<N, S>,
  ) => void;

  leave?: <N extends AstNode>(
    node: N,
    ctx: WalkContext<N, S>,
  ) => void;

  /**
   * Return the scope used for this node's descendants.
   */
  scope?: (node: AstNode, ctx: ImmutableWalkContext<AstNode, S>) => S | void;

  /**
   * Inspect or transform a parent-to-child edge before the child is visited.
   * Return a scope to override the scope used for this child edge only.
   */
  edge?: (
    ctx: WalkEdgeContext<S>,
  ) => S | void;
}

/** Initial traversal options for {@link walk}. */
export interface WalkOptions<S = undefined> {
  /** Initial scope value passed to the root callback context. */
  scope?: S;
}

type NodeCategory = AstNodeCategory;

interface InternalWalkState<S> {
  parent?: AstNode;
  role: WalkRole;
  field?: string;
  index?: number;
  depth: number;
  scope: S;
  rootCategory: NodeCategory;
  removable: boolean;
  arrayChild: boolean;
}

interface TraversalState {
  stopped: boolean;
}

type WalkMutation =
  | { kind: "none" }
  | { kind: "replace"; node: AstNode }
  | { kind: "remove" }
  | { kind: "splice"; nodes: AstNode[] };

interface CallbackState {
  skipped: boolean;
  mutation: WalkMutation;
  afterReplace?: (replacement: AstNode) => void;
}

interface ChildEdge {
  child: AstNode;
  spec: AstChildSpec;
  role: Exclude<WalkRole, "root">;
  field: string;
  index?: number;
  removable: boolean;
  array: boolean;
}

type VisitResult =
  | { kind: "node"; node: AstNode }
  | { kind: "nodes"; nodes: AstNode[] }
  | { kind: "removed" };

/**
 * Traverse and transform a WGSL AST subtree.
 *
 * Traversal is `enter` -> children -> `leave`. Use `ctx.replace(node)` to
 * replace the current node, `ctx.remove()` to remove it from a removable child
 * position, `ctx.skip()` to suppress child traversal for the current node, and
 * `ctx.stop()` to stop traversal after the current callback returns.
 */
export function walk<N extends AstNode, S = undefined>(
  root: N,
  visitor: WalkVisitor<S>,
  options: WalkOptions<S> = {},
): WalkReplacement<N> {
  assertKnownKind(root);
  const rootCategory = nodeCategory(root);
  const result = visit(root, visitor, {
    role: "root",
    depth: 0,
    scope: options.scope as S,
    rootCategory,
    removable: false,
    arrayChild: false,
  }, { stopped: false });

  if (result.kind === "removed") {
    throw new Error("cannot remove AST root");
  }
  if (result.kind === "nodes") {
    throw new Error("cannot splice AST root");
  }
  return result.node as WalkReplacement<N>;
}

function visit<S>(
  node: AstNode,
  visitor: WalkVisitor<S>,
  state: InternalWalkState<S>,
  traversal: TraversalState,
): VisitResult {
  assertKnownKind(node);

  const enterState = createCallbackState();
  visitor.enter?.(node as never, createWalkContext(state, enterState, traversal));

  const enterResult = resultForMutation(enterState.mutation);
  if (enterResult) return enterResult;

  let current = nodeForMutation(enterState.mutation, node);
  if (traversal.stopped) return { kind: "node", node: current };

  const scopeCtx = createImmutableWalkContext(state);
  const childScope = visitor.scope?.(current, scopeCtx) ?? state.scope;

  if (!enterState.skipped) {
    current = mapChildren(current, visitor, state, childScope, traversal);
  }

  if (traversal.stopped) return { kind: "node", node: current };

  const leaveState = createCallbackState();
  visitor.leave?.(current as never, createWalkContext(state, leaveState, traversal));

  const leaveResult = resultForMutation(leaveState.mutation);
  if (leaveResult) return leaveResult;
  current = nodeForMutation(leaveState.mutation, current);

  return { kind: "node", node: current };
}

function createCallbackState(skipped = false): CallbackState {
  return {
    skipped,
    mutation: { kind: "none" },
  };
}

function resultForMutation(mutation: WalkMutation): VisitResult | undefined {
  switch (mutation.kind) {
    case "remove":
      return { kind: "removed" };
    case "splice":
      return { kind: "nodes", nodes: mutation.nodes };
    case "replace":
    case "none":
      return undefined;
  }
}

function nodeForMutation(mutation: WalkMutation, fallback: AstNode): AstNode {
  return mutation.kind === "replace" ? mutation.node : fallback;
}

function childWalkState<S>(
  parentState: InternalWalkState<S>,
  parent: AstNode,
  edge: ChildEdge,
  scope: S,
): InternalWalkState<S> {
  const next: InternalWalkState<S> = {
    parent,
    role: edge.role,
    field: edge.field,
    depth: parentState.depth + 1,
    scope,
    rootCategory: parentState.rootCategory,
    removable: edge.removable,
    arrayChild: edge.array,
  };
  if (edge.index !== undefined) next.index = edge.index;
  return next;
}

function createWalkContext<N extends AstNode, S>(
  state: InternalWalkState<S>,
  callbackState: CallbackState,
  traversal: TraversalState,
): WalkContext<N, S> {
  const ctx = {
    role: state.role,
    depth: state.depth,
    scope: state.scope,
    skip() {
      callbackState.skipped = true;
    },
    replace(replacement: AstNode) {
      assertKnownKind(replacement);
      assertReplacementCompatible(state, replacement);
      callbackState.mutation = { kind: "replace", node: replacement };
      callbackState.afterReplace?.(replacement);
    },
    remove() {
      if (!state.removable) {
        throw new Error(`cannot remove AST node for role ${JSON.stringify(state.role)}`);
      }
      callbackState.mutation = { kind: "remove" };
    },
    splice(replacements: AstNode[]) {
      if (!state.arrayChild || state.index === undefined) {
        throw new Error(`cannot splice AST node for role ${JSON.stringify(state.role)}`);
      }
      for (const replacement of replacements) {
        assertKnownKind(replacement);
        assertReplacementCompatible(state, replacement);
      }
      callbackState.mutation = { kind: "splice", nodes: replacements };
    },
    stop() {
      traversal.stopped = true;
    },
  } as WalkContext<N, S>;
  if (state.parent !== undefined) (ctx as { parent?: AstNode }).parent = state.parent;
  if (state.field !== undefined) (ctx as { field?: string }).field = state.field;
  if (state.index !== undefined) (ctx as { index?: number }).index = state.index;
  return ctx;
}

function createImmutableWalkContext<N extends AstNode, S>(
  state: InternalWalkState<S>,
): ImmutableWalkContext<N, S> {
  const ctx = {
    role: state.role,
    depth: state.depth,
    scope: state.scope,
  } as ImmutableWalkContext<N, S>;
  if (state.parent !== undefined) (ctx as { parent?: AstNode }).parent = state.parent;
  if (state.field !== undefined) (ctx as { field?: string }).field = state.field;
  if (state.index !== undefined) (ctx as { index?: number }).index = state.index;
  return ctx;
}

function mapChildren<S>(
  node: AstNode,
  visitor: WalkVisitor<S>,
  parentState: InternalWalkState<S>,
  scope: S,
  traversal: TraversalState,
): AstNode {
  const specs = childSpecs(node);
  const target = node as unknown as Record<string, unknown>;

  for (const spec of specs) {
    if (traversal.stopped) break;

    if (spec.array) {
      const value = target[spec.field];
      if (value === undefined || value === null) {
        if (spec.optional) continue;
        target[spec.field] = [];
        continue;
      }
      if (!Array.isArray(value)) {
        throw new Error(`expected AST child array at ${node.kind}.${spec.field}`);
      }

      const nextChildren: AstNode[] = [];
      for (let index = 0; index < value.length; index++) {
        const child = value[index];
        const mapped = mapChild(node, spec, child, index, visitor, parentState, scope, traversal);
        if (mapped.kind === "node") nextChildren.push(mapped.node);
        else if (mapped.kind === "nodes") nextChildren.push(...mapped.nodes);
        if (traversal.stopped) {
          nextChildren.push(...value.slice(index + 1) as AstNode[]);
          break;
        }
      }
      target[spec.field] = nextChildren;
      continue;
    }

    const value = target[spec.field];
    if (value === undefined || value === null) {
      if (spec.optional) continue;
      throw new Error(`expected AST child at ${node.kind}.${spec.field}`);
    }
    const mapped = mapChild(node, spec, value, undefined, visitor, parentState, scope, traversal);
    if (mapped.kind === "removed") {
      if (!spec.optional) {
        throw new Error(`cannot remove required AST child at ${node.kind}.${spec.field}`);
      }
      target[spec.field] = undefined;
    } else if (mapped.kind === "nodes") {
      throw new Error(`cannot splice required AST child at ${node.kind}.${spec.field}`);
    } else {
      target[spec.field] = mapped.node;
    }
  }

  return node;
}

function mapChild<S>(
  parent: AstNode,
  spec: AstChildSpec,
  child: unknown,
  index: number | undefined,
  visitor: WalkVisitor<S>,
  parentState: InternalWalkState<S>,
  scope: S,
  traversal: TraversalState,
): VisitResult {
  if (!isAstNode(child)) {
    const suffix = index === undefined ? spec.field : `${spec.field}[${index}]`;
    throw new Error(`expected AST child at ${parent.kind}.${suffix}`);
  }
  assertKnownKind(child);
  const edge: ChildEdge = {
    child,
    spec,
    role: spec.role,
    field: spec.field,
    removable: spec.array || spec.optional === true,
    array: spec.array === true,
  };
  if (index !== undefined) edge.index = index;

  const edgeState = childWalkState(parentState, parent, edge, parentState.scope);
  const callbackState = createCallbackState();
  const edgeCtx = createWalkEdgeContext(parentState, parent, edge, scope, callbackState, traversal);
  const returnedScope = visitor.edge?.(edgeCtx);

  const mutationResult = resultForMutation(callbackState.mutation);
  if (mutationResult) return mutationResult;

  edge.child = nodeForMutation(callbackState.mutation, edge.child);
  const childScope = returnedScope === undefined ? edgeCtx.childScope : returnedScope;
  if (traversal.stopped || callbackState.skipped) return { kind: "node", node: edge.child };

  const childState = {
    ...edgeState,
    scope: childScope,
  };
  return visit(edge.child, visitor, childState, traversal);
}

function createWalkEdgeContext<S>(
  parentState: InternalWalkState<S>,
  parent: AstNode,
  edge: ChildEdge,
  childScope: S,
  callbackState: CallbackState,
  traversal: TraversalState,
): WalkEdgeContext<S> {
  const childState = childWalkState(parentState, parent, edge, parentState.scope);
  const ctx = createWalkContext(childState, callbackState, traversal) as unknown as WalkEdgeContext<S> & {
    child: AstNode;
    spec: AstChildSpec;
    edgeMeta: AstChildSpec;
    childScope: S;
    removable: boolean;
  };
  ctx.child = edge.child;
  ctx.spec = edge.spec;
  ctx.edgeMeta = edge.spec;
  ctx.childScope = childScope;
  ctx.removable = edge.removable;
  callbackState.afterReplace = (replacement) => {
    edge.child = replacement;
    ctx.child = replacement;
  };
  return ctx;
}

function childSpecs(node: AstNode): readonly AstChildSpec[] {
  const specs = (AST_CHILDREN as Record<string, readonly AstChildSpec[] | undefined>)[node.kind];
  if (!specs) throwUnexpectedKind(node);
  return specs;
}

function assertKnownKind(node: unknown): asserts node is AstNode {
  if (!isAstNode(node)) throwUnexpectedKind(node);
  childSpecs(node);
}

function assertReplacementCompatible(state: InternalWalkState<unknown>, node: AstNode): void {
  const valid = state.role === "root"
    ? matchesRootCategory(state.rootCategory, node)
    : matchesRole(state.role, node);
  if (!valid) {
    throw new Error(`invalid AST replacement for role ${JSON.stringify(state.role)}: ${JSON.stringify(node)}`);
  }
}

function matchesRootCategory(category: NodeCategory, node: AstNode): boolean {
  return matchesCategory(category, node);
}

function matchesRole(role: Exclude<WalkRole, "root">, node: AstNode): boolean {
  if (role === "block") return node.kind === "BlockStmt";
  if (role === "callee") return isExprNode(node);
  return matchesCategory(role, node);
}

function nodeCategory(node: AstNode): NodeCategory {
  const category = astKindPrimaryCategory(node.kind);
  if (!category) throwUnexpectedKind(node);
  return category;
}

function matchesCategory(category: NodeCategory, node: { kind: string }): boolean {
  return astKindMatchesCategory(node.kind, category);
}

function isAstNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && typeof (value as { kind?: unknown }).kind === "string";
}

/**
 * Test whether a node kind is a top-level declaration.
 *
 * @param node - Object with a WGSL AST `kind` discriminant.
 * @returns `true` when `node` is a {@link Decl} node.
 */
export function isDeclNode(node: { kind: string }): node is Decl {
  return matchesCategory("decl", node);
}

/**
 * Test whether a node kind is a statement.
 *
 * @param node - Object with a WGSL AST `kind` discriminant.
 * @returns `true` when `node` is a {@link Stmt} node.
 */
export function isStmtNode(node: { kind: string }): node is Stmt {
  return matchesCategory("stmt", node);
}

/**
 * Test whether a node kind is an expression.
 *
 * @param node - Object with a WGSL AST `kind` discriminant.
 * @returns `true` when `node` is an {@link Expr} node.
 */
export function isExprNode(node: { kind: string }): node is Expr {
  return matchesCategory("expr", node);
}

/**
 * Test whether a node kind is a type-syntax node.
 *
 * @param node - Object with a WGSL AST `kind` discriminant.
 * @returns `true` when `node` is a {@link TypeNode}.
 */
export function isTypeNode(node: { kind: string }): node is TypeNode {
  return matchesCategory("type", node);
}

function throwUnexpectedKind(node: unknown): never {
  throw new Error(`unexpected AST kind: ${JSON.stringify(node)}`);
}

