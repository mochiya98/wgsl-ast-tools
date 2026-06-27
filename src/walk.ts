import { assertNever, type Attribute, type Decl, type Expr, type Module, type Stmt, type TypeNode } from "./ast.js";

/**
 * Visitor callbacks for AST traversal.
 *
 * Each `enter*` callback is invoked before descending into child nodes, and each
 * `leave*` callback is invoked after. Returning a node replaces the current
 * node; returning `undefined` leaves it unchanged.
 */
export interface AstVisitor {
  enterModule?: (module: Module) => Module | void;
  leaveModule?: (module: Module) => Module | void;
  enterDecl?: (decl: Decl) => Decl | void;
  leaveDecl?: (decl: Decl) => Decl | void;
  enterStmt?: (stmt: Stmt) => Stmt | void;
  leaveStmt?: (stmt: Stmt) => Stmt | void;
  enterExpr?: (expr: Expr) => Expr | void;
  leaveExpr?: (expr: Expr) => Expr | void;
  enterType?: (type: TypeNode) => TypeNode | void;
  leaveType?: (type: TypeNode) => TypeNode | void;
  enterAttribute?: (attr: Attribute) => void;
  leaveAttribute?: (attr: Attribute) => void;
}

const walkAttributes = (attrs: Attribute[], visitor: AstVisitor): void => {
  for (const attr of attrs) {
    visitor.enterAttribute?.(attr);
    attr.args = attr.args.map((arg) => walkExpr(arg, visitor));
    visitor.leaveAttribute?.(attr);
  }
};

/**
 * Traverse a {@link Module} with the provided visitor.
 *
 * @param module - The module to traverse.
 * @param visitor - Visitor callbacks.
 * @returns The resulting module, with any replacements applied.
 */
export const walkModule = (module: Module, visitor: AstVisitor): Module => {
  const entered = visitor.enterModule?.(module) ?? module;
  entered.declarations = entered.declarations.map((decl) => walkDecl(decl, visitor));
  return visitor.leaveModule?.(entered) ?? entered;
};

/**
 * Traverse a declaration with the provided visitor.
 *
 * @param decl - The declaration to traverse.
 * @param visitor - Visitor callbacks.
 * @returns The resulting declaration, with any replacements applied.
 */
export const walkDecl = (decl: Decl, visitor: AstVisitor): Decl => {
  const d = visitor.enterDecl?.(decl) ?? decl;
  switch (d.kind) {
    case "EnableDecl":
    case "DiagnosticDecl":
      break;
    case "StructDecl":
      walkAttributes(d.attributes, visitor);
      for (const member of d.members) {
        walkAttributes(member.attributes, visitor);
        member.type = walkType(member.type, visitor);
      }
      break;
    case "FunctionDecl":
      walkAttributes(d.attributes, visitor);
      for (const param of d.params) {
        walkAttributes(param.attributes, visitor);
        param.type = walkType(param.type, visitor);
      }
      walkAttributes(d.returnAttrs, visitor);
      if (d.returnType) d.returnType = walkType(d.returnType, visitor);
      d.body = walkStmt(d.body, visitor) as typeof d.body;
      break;
    case "VarDecl":
      walkAttributes(d.attributes, visitor);
      if (d.type) d.type = walkType(d.type, visitor);
      if (d.init) d.init = walkExpr(d.init, visitor);
      break;
    case "LexicalDecl":
      if (d.type) d.type = walkType(d.type, visitor);
      d.init = walkExpr(d.init, visitor);
      break;
    case "OverrideDecl":
      walkAttributes(d.attributes, visitor);
      if (d.type) d.type = walkType(d.type, visitor);
      if (d.init) d.init = walkExpr(d.init, visitor);
      break;
    case "AliasDecl":
      d.type = walkType(d.type, visitor);
      break;
    case "ConstAssertDecl":
      d.condition = walkExpr(d.condition, visitor);
      break;
    default:
      assertNever(d);
  }
  return visitor.leaveDecl?.(d) ?? d;
};

/**
 * Traverse a statement with the provided visitor.
 *
 * @param stmt - The statement to traverse.
 * @param visitor - Visitor callbacks.
 * @returns The resulting statement, with any replacements applied.
 */
export const walkStmt = (stmt: Stmt, visitor: AstVisitor): Stmt => {
  const s = visitor.enterStmt?.(stmt) ?? stmt;
  switch (s.kind) {
    case "BlockStmt":
      s.statements = s.statements.map((child) => walkStmt(child, visitor));
      break;
    case "ReturnStmt":
      if (s.value) s.value = walkExpr(s.value, visitor);
      break;
    case "IfStmt":
      s.condition = walkExpr(s.condition, visitor);
      s.body = walkStmt(s.body, visitor) as typeof s.body;
      if (s.else) s.else = walkStmt(s.else, visitor) as typeof s.else;
      break;
    case "ForStmt":
      if (s.init) s.init = walkStmt(s.init, visitor);
      if (s.condition) s.condition = walkExpr(s.condition, visitor);
      if (s.update) s.update = walkStmt(s.update, visitor);
      s.body = walkStmt(s.body, visitor) as typeof s.body;
      break;
    case "WhileStmt":
      s.condition = walkExpr(s.condition, visitor);
      s.body = walkStmt(s.body, visitor) as typeof s.body;
      break;
    case "LoopStmt":
      s.body = walkStmt(s.body, visitor) as typeof s.body;
      if (s.continuing) s.continuing = walkStmt(s.continuing, visitor) as typeof s.continuing;
      break;
    case "BreakIfStmt":
      s.condition = walkExpr(s.condition, visitor);
      break;
    case "AssignStmt":
      s.left = walkExpr(s.left, visitor);
      if (s.right) s.right = walkExpr(s.right, visitor);
      break;
    case "ExprStmt":
      s.expr = walkExpr(s.expr, visitor);
      break;
    case "SwitchStmt":
      s.selector = walkExpr(s.selector, visitor);
      for (const clause of s.cases) {
        clause.selectors = clause.selectors.map((selector) => walkExpr(selector, visitor));
        clause.body = walkStmt(clause.body, visitor) as typeof clause.body;
      }
      break;
    case "VarDecl":
      walkAttributes(s.attributes, visitor);
      if (s.type) s.type = walkType(s.type, visitor);
      if (s.init) s.init = walkExpr(s.init, visitor);
      break;
    case "LexicalDecl":
      if (s.type) s.type = walkType(s.type, visitor);
      s.init = walkExpr(s.init, visitor);
      break;
    case "ConstAssertDecl":
      s.condition = walkExpr(s.condition, visitor);
      break;
    case "BreakStmt":
    case "ContinueStmt":
    case "DiscardStmt":
      break;
    default:
      assertNever(s);
  }
  return visitor.leaveStmt?.(s) ?? s;
};

/**
 * Traverse an expression with the provided visitor.
 *
 * @param expr - The expression to traverse.
 * @param visitor - Visitor callbacks.
 * @returns The resulting expression, with any replacements applied.
 */
export const walkExpr = (expr: Expr, visitor: AstVisitor): Expr => {
  const e = visitor.enterExpr?.(expr) ?? expr;
  switch (e.kind) {
    case "IdentExpr":
    case "LiteralExpr":
      break;
    case "ParenExpr":
      e.expr = walkExpr(e.expr, visitor);
      break;
    case "UnaryExpr":
      e.operand = walkExpr(e.operand, visitor);
      break;
    case "BinaryExpr":
      e.left = walkExpr(e.left, visitor);
      e.right = walkExpr(e.right, visitor);
      break;
    case "CallExpr":
      e.callee = walkExpr(e.callee, visitor) as typeof e.callee;
      e.args = e.args.map((arg) => walkExpr(arg, visitor));
      break;
    case "IndexExpr":
      e.expr = walkExpr(e.expr, visitor);
      e.index = walkExpr(e.index, visitor);
      break;
    case "MemberExpr":
      e.expr = walkExpr(e.expr, visitor);
      break;
    case "ConstructExpr":
      e.type = walkType(e.type, visitor);
      e.args = e.args.map((arg) => walkExpr(arg, visitor));
      break;
    case "BitcastExpr":
      e.type = walkType(e.type, visitor);
      e.expr = walkExpr(e.expr, visitor);
      break;
    default:
      assertNever(e);
  }
  return visitor.leaveExpr?.(e) ?? e;
};

/**
 * Traverse a type node with the provided visitor.
 *
 * @param type - The type node to traverse.
 * @param visitor - Visitor callbacks.
 * @returns The resulting type node, with any replacements applied.
 */
export const walkType = (type: TypeNode, visitor: AstVisitor): TypeNode => {
  const t = visitor.enterType?.(type) ?? type;
  switch (t.kind) {
    case "NamedType":
      t.typeParams = t.typeParams.map((param) => walkType(param, visitor));
      break;
    case "ArrayType":
      if (t.element) t.element = walkType(t.element, visitor);
      if (t.size) t.size = walkExpr(t.size, visitor);
      break;
    case "BindingArrayType":
      t.element = walkType(t.element, visitor);
      if (t.size) t.size = walkExpr(t.size, visitor);
      break;
    case "PtrType":
      t.pointeeType = walkType(t.pointeeType, visitor);
      break;
    default:
      assertNever(t);
  }
  return visitor.leaveType?.(t) ?? t;
};
