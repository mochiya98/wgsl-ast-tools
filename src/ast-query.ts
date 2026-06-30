import type {
  AliasDecl,
  Decl,
  Expr,
  FunctionDecl,
  IdentExpr,
  LexicalDecl,
  Module,
  NamedType,
  OverrideDecl,
  Parameter,
  StructDecl,
  StructMember,
  TypeNode,
  VarDecl,
} from "./ast.js";
import {
  AST_KIND_META,
  MODULE_DECL_LIST_BY_KIND,
  type AstBindingNamespace,
  type AstKindMeta,
  type AstReferenceNamespace,
  type ModuleDeclIndexName,
} from "./ast-schema.js";
import type { AstNode } from "./walk.js";

export type {
  AstBindingNamespace,
  AstReferenceNamespace,
  ModuleDeclIndexName,
} from "./ast-schema.js";

/** AST node variants that introduce a WGSL name. */
export type AstBindingNode =
  | StructDecl
  | StructMember
  | FunctionDecl
  | Parameter
  | VarDecl
  | LexicalDecl
  | OverrideDecl
  | AliasDecl;

/** AST node variants that reference a WGSL value or type name. */
export type AstReferenceNode = IdentExpr | NamedType;

/**
 * Normalized binding information for a declaration-like AST node.
 *
 * Use {@link bindingOf} to obtain this metadata without switching on every
 * concrete binding node kind yourself.
 */
export interface AstBinding<N extends AstBindingNode = AstBindingNode> {
  /** AST node that owns the binding. */
  readonly node: N;
  /** Source-level name introduced by the binding node. */
  readonly name: string;
  /** Name lookup namespace populated by this binding. */
  readonly namespace: AstBindingNamespace;
}

/**
 * Normalized reference information for an identifier-like AST node.
 *
 * Use {@link referenceOf} to distinguish value references from type references
 * while preserving the original AST node.
 */
export interface AstReference<N extends AstReferenceNode = AstReferenceNode> {
  /** AST node that owns the reference. */
  readonly node: N;
  /** Source-level name referenced by the node. */
  readonly name: string;
  /** Name lookup namespace read by this reference. */
  readonly namespace: AstReferenceNamespace;
}

/** Location of a module declaration in the flat and categorized module lists. */
export interface ModuleDeclIndex {
  /** Index in `module.declarations`, or -1 when the declaration is absent. */
  readonly declarations: number;
  /** Categorized module array containing the declaration, when the AST keeps one for this declaration kind. */
  readonly list?: ModuleDeclIndexName;
  /** Index in the categorized module array, or -1 when absent. */
  readonly index?: number;
}

/**
 * Return binding metadata for a node that introduces a WGSL name.
 *
 * Nodes that do not introduce names return `undefined`. The result identifies
 * the binding namespace so callers can build value, type, and field symbol
 * tables without duplicating AST-kind checks.
 */
export function bindingOf(node: AstNode): AstBinding | undefined {
  const binding = metaFor(node)?.binding;
  if (!binding) return undefined;
  const name = (node as unknown as { name?: unknown })[binding.nameField];
  return typeof name === "string"
    ? { node: node as AstBindingNode, name, namespace: binding.namespace }
    : undefined;
}

/**
 * Return reference metadata for a node that reads a WGSL name.
 *
 * Identifier expressions are value references and named types are type
 * references. Nodes that are not name references return `undefined`.
 */
export function referenceOf(node: AstNode): AstReference | undefined {
  const reference = metaFor(node)?.reference;
  if (!reference) return undefined;
  const name = (node as unknown as { name?: unknown })[reference.nameField];
  return typeof name === "string"
    ? { node: node as AstReferenceNode, name, namespace: reference.namespace }
    : undefined;
}

/**
 * Locate a declaration within a module's flat declaration array and, when
 * applicable, the matching categorized module array.
 */
export function moduleIndexForDecl(
  module: Module,
  decl: Decl,
): ModuleDeclIndex {
  const declarations = module.declarations.indexOf(decl);
  const list = moduleListForDecl(decl);
  if (!list) return { declarations };
  return { declarations, list, index: module[list].indexOf(decl as never) };
}

/** Return whether `node` is one of the AST variants accepted by {@link bindingOf}. */
export function isBindingNode(node: AstNode): node is AstBindingNode {
  return bindingOf(node) !== undefined;
}

/** Return whether `node` is one of the AST variants accepted by {@link referenceOf}. */
export function isReferenceNode(node: AstNode): node is AstReferenceNode {
  return referenceOf(node) !== undefined;
}

/** Return the categorized module array used by a top-level declaration kind. */
export function moduleListForDecl(decl: Decl): ModuleDeclIndexName | undefined {
  return MODULE_DECL_LIST_BY_KIND[decl.kind];
}

/** Return whether a top-level declaration kind is eligible for DCE pruning. */
export function isRemovableTopLevelDeclKind(kind: Decl["kind"]): boolean {
  return (
    (AST_KIND_META as Record<string, AstKindMeta | undefined>)[kind]
      ?.removableTopLevel === true
  );
}

/** Narrow an expression-or-type node to a value reference. */
export function isValueReference(node: Expr | TypeNode): node is IdentExpr {
  return node.kind === "IdentExpr";
}

/** Narrow an expression-or-type node to a type reference. */
export function isTypeReference(node: Expr | TypeNode): node is NamedType {
  return node.kind === "NamedType";
}

function metaFor(node: AstNode): AstKindMeta | undefined {
  return (AST_KIND_META as Record<string, AstKindMeta | undefined>)[node.kind];
}
