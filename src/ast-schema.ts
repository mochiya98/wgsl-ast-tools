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
import type { WalkRole } from "./walk.js";

type InternalAstNode =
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

type InternalWalkRole = Exclude<WalkRole, "root">;

/**
 * Semantic context in which an expression child is evaluated.
 *
 * This metadata is used by semantic traversal to distinguish ordinary values,
 * call callee positions, and expressions that must preserve WGSL
 * storage-reference behavior.
 */
export type AstExpressionContext =
  | "value"
  | "callee"
  | "storageReference"
  | "storageBase";

/** Metadata describing one child edge for an AST node kind. */
export interface AstChildSpec {
  /** Traversal role assigned to the child node. */
  role: InternalWalkRole;
  /** Field name on the parent node that contains the child. */
  field: string;
  /** Whether the field is an array of child nodes. */
  array?: boolean;
  /** Whether the child field may be absent. */
  optional?: boolean;
  /** Semantic expression role for this child edge. Omitted means ordinary value context. */
  exprRole?: AstExpressionContext;
  /** Whether storage-reference context flows through this edge to the child expression. */
  propagatesStorageReference?: boolean;
  /** Context used when storage-reference context is propagated through this edge. */
  storageReferencePropagation?: Extract<
    AstExpressionContext,
    "storageReference" | "storageBase"
  >;
}

/** Primary structural category used to validate and traverse AST node kinds. */
export type AstNodeCategory =
  | "module"
  | "decl"
  | "stmt"
  | "expr"
  | "type"
  | "attribute"
  | "parameter"
  | "structMember"
  | "switchCase"
  | "switchSelector";

/** Namespace in which an AST node introduces a named binding. */
export type AstBindingNamespace = "value" | "type" | "field";

/** Namespace in which an AST node refers to an existing binding. */
export type AstReferenceNamespace = "value" | "type";

/** Categorized declaration arrays on {@link Module}. */
export type ModuleDeclIndexName =
  | "enables"
  | "diagnostics"
  | "structs"
  | "functions"
  | "globalVars"
  | "aliases"
  | "values"
  | "overrides";

/** Schema metadata for a concrete AST node kind. */
export interface AstKindMeta {
  /** Primary category used when a node is walked as a root. */
  category: AstNodeCategory;
  /** Additional categories this kind may satisfy in child roles. */
  extraCategories?: readonly AstNodeCategory[];
  /** Binding introduced by this node kind, when it declares a name. */
  binding?: {
    namespace: AstBindingNamespace;
    nameField: "name";
  };
  /** Reference read by this node kind, when it names another declaration. */
  reference?: {
    namespace: AstReferenceNamespace;
    nameField: "name";
  };
  /** Module declaration index array for this declaration kind. */
  moduleList?: ModuleDeclIndexName;
  /** Whether a top-level declaration of this kind can be removed by DCE. */
  removableTopLevel?: boolean;
  children: readonly AstChildSpec[];
}

export const AST_KIND_META = {
  Module: {
    category: "module",
    children: [{ role: "decl", field: "declarations", array: true }],
  },
  Attribute: {
    category: "attribute",
    children: [{ role: "expr", field: "args", array: true, exprRole: "value" }],
  },
  StructDecl: {
    category: "decl",
    binding: { namespace: "type", nameField: "name" },
    moduleList: "structs",
    removableTopLevel: true,
    children: [
      { role: "attribute", field: "attributes", array: true },
      { role: "structMember", field: "members", array: true },
    ],
  },
  StructMember: {
    category: "structMember",
    binding: { namespace: "field", nameField: "name" },
    children: [
      { role: "attribute", field: "attributes", array: true },
      { role: "type", field: "type" },
    ],
  },
  FunctionDecl: {
    category: "decl",
    binding: { namespace: "value", nameField: "name" },
    moduleList: "functions",
    removableTopLevel: true,
    children: [
      { role: "attribute", field: "attributes", array: true },
      { role: "parameter", field: "params", array: true },
      { role: "attribute", field: "returnAttrs", array: true },
      { role: "type", field: "returnType", optional: true },
      { role: "block", field: "body" },
    ],
  },
  Parameter: {
    category: "parameter",
    binding: { namespace: "value", nameField: "name" },
    children: [
      { role: "attribute", field: "attributes", array: true },
      { role: "type", field: "type" },
    ],
  },
  VarDecl: {
    category: "decl",
    extraCategories: ["stmt"],
    binding: { namespace: "value", nameField: "name" },
    moduleList: "globalVars",
    removableTopLevel: true,
    children: [
      { role: "attribute", field: "attributes", array: true },
      { role: "type", field: "type", optional: true },
      { role: "expr", field: "init", optional: true, exprRole: "value" },
    ],
  },
  LexicalDecl: {
    category: "decl",
    extraCategories: ["stmt"],
    binding: { namespace: "value", nameField: "name" },
    moduleList: "values",
    removableTopLevel: true,
    children: [
      { role: "type", field: "type", optional: true },
      { role: "expr", field: "init", exprRole: "value" },
    ],
  },
  OverrideDecl: {
    category: "decl",
    binding: { namespace: "value", nameField: "name" },
    moduleList: "overrides",
    children: [
      { role: "attribute", field: "attributes", array: true },
      { role: "type", field: "type", optional: true },
      { role: "expr", field: "init", optional: true, exprRole: "value" },
    ],
  },
  AliasDecl: {
    category: "decl",
    binding: { namespace: "type", nameField: "name" },
    moduleList: "aliases",
    removableTopLevel: true,
    children: [{ role: "type", field: "type" }],
  },
  ConstAssertDecl: {
    category: "decl",
    extraCategories: ["stmt"],
    children: [{ role: "expr", field: "condition", exprRole: "value" }],
  },
  BlockStmt: {
    category: "stmt",
    children: [{ role: "stmt", field: "statements", array: true }],
  },
  ReturnStmt: {
    category: "stmt",
    children: [
      { role: "expr", field: "value", optional: true, exprRole: "value" },
    ],
  },
  IfStmt: {
    category: "stmt",
    children: [
      { role: "expr", field: "condition", exprRole: "value" },
      { role: "block", field: "body" },
      { role: "stmt", field: "else", optional: true },
    ],
  },
  ForStmt: {
    category: "stmt",
    children: [
      { role: "stmt", field: "init", optional: true },
      { role: "expr", field: "condition", optional: true, exprRole: "value" },
      { role: "stmt", field: "update", optional: true },
      { role: "block", field: "body" },
    ],
  },
  WhileStmt: {
    category: "stmt",
    children: [
      { role: "expr", field: "condition", exprRole: "value" },
      { role: "block", field: "body" },
    ],
  },
  LoopStmt: {
    category: "stmt",
    children: [
      { role: "block", field: "body" },
      { role: "block", field: "continuing", optional: true },
    ],
  },
  BreakIfStmt: {
    category: "stmt",
    children: [{ role: "expr", field: "condition", exprRole: "value" }],
  },
  AssignStmt: {
    category: "stmt",
    children: [
      { role: "expr", field: "left", exprRole: "storageReference" },
      { role: "expr", field: "right", optional: true, exprRole: "value" },
    ],
  },
  ExprStmt: {
    category: "stmt",
    children: [{ role: "expr", field: "expr", exprRole: "value" }],
  },
  SwitchStmt: {
    category: "stmt",
    children: [
      { role: "expr", field: "selector", exprRole: "value" },
      { role: "switchCase", field: "cases", array: true },
    ],
  },
  SwitchCaseClause: {
    category: "switchCase",
    children: [
      { role: "switchSelector", field: "selectors", array: true },
      { role: "block", field: "body" },
    ],
  },
  ExprSelector: {
    category: "switchSelector",
    children: [{ role: "expr", field: "expr", exprRole: "value" }],
  },
  NamedType: {
    category: "type",
    reference: { namespace: "type", nameField: "name" },
    children: [{ role: "type", field: "typeParams", array: true }],
  },
  ArrayType: {
    category: "type",
    children: [
      { role: "type", field: "element" },
      { role: "expr", field: "size", optional: true, exprRole: "value" },
    ],
  },
  BindingArrayType: {
    category: "type",
    children: [
      { role: "type", field: "element" },
      { role: "expr", field: "size", optional: true, exprRole: "value" },
    ],
  },
  PtrType: {
    category: "type",
    children: [{ role: "type", field: "pointeeType" }],
  },
  ParenExpr: {
    category: "expr",
    children: [{ role: "expr", field: "expr", exprRole: "value" }],
  },
  UnaryExpr: {
    category: "expr",
    children: [
      {
        role: "expr",
        field: "operand",
        propagatesStorageReference: true,
        storageReferencePropagation: "storageBase",
      },
    ],
  },
  BinaryExpr: {
    category: "expr",
    children: [
      { role: "expr", field: "left", exprRole: "value" },
      { role: "expr", field: "right", exprRole: "value" },
    ],
  },
  CallExpr: {
    category: "expr",
    children: [
      { role: "callee", field: "callee", exprRole: "callee" },
      { role: "expr", field: "args", array: true, exprRole: "value" },
    ],
  },
  IndexExpr: {
    category: "expr",
    children: [
      {
        role: "expr",
        field: "expr",
        propagatesStorageReference: true,
        storageReferencePropagation: "storageReference",
      },
      { role: "expr", field: "index", exprRole: "value" },
    ],
  },
  MemberExpr: {
    category: "expr",
    children: [
      {
        role: "expr",
        field: "expr",
        propagatesStorageReference: true,
        storageReferencePropagation: "storageReference",
      },
    ],
  },
  ConstructExpr: {
    category: "expr",
    children: [
      { role: "type", field: "type" },
      { role: "expr", field: "args", array: true, exprRole: "value" },
    ],
  },
  BitcastExpr: {
    category: "expr",
    children: [
      { role: "type", field: "type" },
      { role: "expr", field: "expr", exprRole: "value" },
    ],
  },
  EnableDecl: { category: "decl", moduleList: "enables", children: [] },
  DiagnosticDecl: { category: "decl", moduleList: "diagnostics", children: [] },
  BreakStmt: { category: "stmt", children: [] },
  ContinueStmt: { category: "stmt", children: [] },
  DiscardStmt: { category: "stmt", children: [] },
  LiteralExpr: { category: "expr", children: [] },
  IdentExpr: {
    category: "expr",
    reference: { namespace: "value", nameField: "name" },
    children: [],
  },
  DefaultSelector: { category: "switchSelector", children: [] },
} as const satisfies Record<InternalAstNode["kind"], AstKindMeta>;

const MODULE_DECL_KINDS = [
  "EnableDecl",
  "DiagnosticDecl",
  "StructDecl",
  "FunctionDecl",
  "VarDecl",
  "AliasDecl",
  "LexicalDecl",
  "OverrideDecl",
  "ConstAssertDecl",
] as const satisfies readonly Decl["kind"][];

export const MODULE_DECL_LIST_BY_KIND = Object.fromEntries(
  MODULE_DECL_KINDS.map((kind) => [
    kind,
    (AST_KIND_META[kind] as AstKindMeta).moduleList,
  ]),
) as {
  readonly [K in Decl["kind"]]: (typeof AST_KIND_META)[K] extends {
    moduleList: infer M extends ModuleDeclIndexName;
  }
    ? M
    : undefined;
};

/** Reason an AST node or child edge introduces a lexical scope. */
export type AstScopeReason =
  | "functionBody"
  | "block"
  | "for"
  | "loopBody"
  | "loopContinuing"
  | "attribute";

/** Schema metadata describing where a lexical scope starts. */
export interface AstScopeSpec {
  /** Scope boundary kind reported to scope-aware walkers. */
  kind: AstScopeReason;
  /** For edge scopes, create this scope using a sibling edge scope as the parent. */
  parentScopeFrom?: string;
  /** Function body scopes declare parameters before body traversal. */
  declare?: "params";
}

export const AST_SCOPE_NODES = {
  BlockStmt: { kind: "block" },
  ForStmt: { kind: "for" },
} as const satisfies Partial<Record<InternalAstNode["kind"], AstScopeSpec>>;

export const AST_SCOPE_EDGES = {
  "FunctionDecl.body": { kind: "functionBody", declare: "params" },
  "LoopStmt.body": { kind: "loopBody" },
  "LoopStmt.continuing": { kind: "loopContinuing", parentScopeFrom: "body" },
  Attribute: { kind: "attribute" },
} as const satisfies Record<string, AstScopeSpec>;

/** Return lexical-scope metadata for a node kind, when the node itself creates a scope. */
export function astScopeNodeSpec(kind: string): AstScopeSpec | undefined {
  return (AST_SCOPE_NODES as Record<string, AstScopeSpec | undefined>)[kind];
}

/**
 * Return lexical-scope metadata for a parent-to-child edge.
 *
 * The lookup first checks a specific `ParentKind.field` rule and then falls
 * back to a child-kind rule for scope boundaries that apply wherever that child
 * kind appears.
 */
export function astScopeEdgeSpec(
  parentKind: string,
  field: string,
  childKind?: string,
): AstScopeSpec | undefined {
  return (
    (AST_SCOPE_EDGES as Record<string, AstScopeSpec | undefined>)[
      `${parentKind}.${field}`
    ] ??
    (childKind
      ? (AST_SCOPE_EDGES as Record<string, AstScopeSpec | undefined>)[childKind]
      : undefined)
  );
}

export const AST_CHILDREN = Object.fromEntries(
  Object.entries(AST_KIND_META).map(([kind, meta]) => [kind, meta.children]),
) as {
  readonly [K in keyof typeof AST_KIND_META]: (typeof AST_KIND_META)[K]["children"];
};

/** Return whether a concrete AST kind satisfies a traversal category. */
export function astKindMatchesCategory(
  kind: string,
  category: AstNodeCategory,
): boolean {
  const meta = (AST_KIND_META as Record<string, AstKindMeta | undefined>)[kind];
  return (
    meta !== undefined &&
    (meta.category === category ||
      meta.extraCategories?.includes(category) === true)
  );
}

/** Return the primary traversal category for a concrete AST kind. */
export function astKindPrimaryCategory(
  kind: string,
): AstNodeCategory | undefined {
  return (AST_KIND_META as Record<string, AstKindMeta | undefined>)[kind]
    ?.category;
}

/** Return all concrete AST kinds that satisfy a traversal category. */
export function astKindsForCategory(
  category: AstNodeCategory,
): readonly string[] {
  return Object.entries(AST_KIND_META)
    .filter(([, meta]) => {
      const typedMeta = meta as AstKindMeta;
      return (
        typedMeta.category === category ||
        typedMeta.extraCategories?.includes(category) === true
      );
    })
    .map(([kind]) => kind);
}
