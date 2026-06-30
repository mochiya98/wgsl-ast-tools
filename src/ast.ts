import { MODULE_DECL_LIST_BY_KIND } from "./ast-schema.js";

/** A source position using 1-based line and column numbers plus a 0-based character offset. */
export interface Position {
  line: number;
  column: number;
  offset: number;
}

/** Source range that bounds a token or AST node in the original WGSL text. */
export interface Span {
  start: Position;
  end: Position;
  source?: string;
}

/**
 * Base shape shared by every node in the WGSL AST.
 *
 * @example
 * A node produced from the tokens `var x = 1;` will have `kind: "VarDecl"`
 * and a `span` covering the whole statement.
 */
export interface BaseNode {
  /** Discriminant that identifies the concrete AST node type. */
  kind: string;
  /** Optional source span that bounds this node in the original WGSL text. */
  span?: Span;
}

/**
 * The root of a parsed WGSL program.
 *
 * @example
 * ```wgsl
 * @fragment
 * fn main() -> @location(0) vec4<f32> { return vec4<f32>(1.0); }
 * ```
 */
export interface Module extends BaseNode {
  kind: "Module";
  declarations: Decl[];
  enables: EnableDecl[];
  diagnostics: DiagnosticDecl[];
  structs: StructDecl[];
  functions: FunctionDecl[];
  globalVars: VarDecl[];
  aliases: AliasDecl[];
  values: LexicalDecl[];
  overrides: OverrideDecl[];
}

/** Any top-level WGSL declaration node that can appear in a {@link Module}. */
export type Decl =
  | EnableDecl
  | DiagnosticDecl
  | StructDecl
  | FunctionDecl
  | VarDecl
  | LexicalDecl
  | OverrideDecl
  | AliasDecl
  | ConstAssertDecl;

/**
 * An `enable` directive that activates WGSL extensions.
 *
 * @example
 * ```wgsl
 * enable f16;
 * ```
 */
export interface EnableDecl extends BaseNode {
  kind: "EnableDecl";
  extensions: string[];
}

/**
 * A `diagnostic` directive that configures compiler diagnostics.
 *
 * @example
 * ```wgsl
 * diagnostic(off, derivative_uniformity);
 * ```
 */
export interface DiagnosticDecl extends BaseNode {
  kind: "DiagnosticDecl";
  severity: string;
  rule: string;
}

/**
 * An attribute applied to a declaration or parameter.
 *
 * @example
 * ```wgsl
 * @location(0)
 * @workgroup_size(8, 8, 1)
 * ```
 */
export interface Attribute extends BaseNode {
  kind: "Attribute";
  name: string;
  args: Expr[];
}

/**
 * A `struct` declaration.
 *
 * @example
 * ```wgsl
 * struct VertexOutput {
 *   @location(0) color: vec4<f32>,
 * };
 * ```
 */
export interface StructDecl extends BaseNode {
  kind: "StructDecl";
  name: string;
  members: StructMember[];
  attributes: Attribute[];
}

/**
 * A single member inside a `struct` declaration.
 *
 * @example
 * ```wgsl
 * @location(0) color: vec4<f32>
 * ```
 */
export interface StructMember extends BaseNode {
  kind: "StructMember";
  name: string;
  type: TypeNode;
  attributes: Attribute[];
}

/**
 * A function declaration.
 *
 * @example
 * ```wgsl
 * @fragment
 * fn main(@location(0) color: vec4<f32>) -> @location(0) vec4<f32> {
 *   return color;
 * }
 * ```
 */
export interface FunctionDecl extends BaseNode {
  kind: "FunctionDecl";
  name: string;
  params: Parameter[];
  returnType?: TypeNode;
  returnAttrs: Attribute[];
  attributes: Attribute[];
  body: BlockStmt;
}

/**
 * A function parameter.
 *
 * @example
 * ```wgsl
 * @location(0) color: vec4<f32>
 * ```
 */
export interface Parameter extends BaseNode {
  kind: "Parameter";
  name: string;
  type: TypeNode;
  attributes: Attribute[];
}

/**
 * A `var` declaration.
 *
 * @example
 * ```wgsl
 * var<uniform> uniforms: Uniforms;
 * ```
 */
export interface VarDecl extends BaseNode {
  kind: "VarDecl";
  name: string;
  type?: TypeNode;
  init?: Expr;
  addressSpace?: string;
  accessMode?: string;
  attributes: Attribute[];
}

/**
 * A `const` declaration or `let` binding.
 *
 * @example
 * ```wgsl
 * const PI = 3.14159;
 * let scale = 2.0;
 * ```
 */
export interface LexicalDecl extends BaseNode {
  kind: "LexicalDecl";
  name: string;
  type?: TypeNode;
  init: Expr;
  /** Whether this node was parsed from `const`; `false` indicates `let`. */
  isConst: boolean;
}

/**
 * An `override` declaration for pipeline-overridable constants.
 *
 * @example
 * ```wgsl
 * @id(1) override scale: f32 = 1.0;
 * ```
 */
export interface OverrideDecl extends BaseNode {
  kind: "OverrideDecl";
  name: string;
  type?: TypeNode;
  init?: Expr;
  attributes: Attribute[];
}

/**
 * A type alias declaration.
 *
 * @example
 * ```wgsl
 * alias float4 = vec4<f32>;
 * ```
 */
export interface AliasDecl extends BaseNode {
  kind: "AliasDecl";
  name: string;
  type: TypeNode;
}

/**
 * A compile-time assertion.
 *
 * @example
 * ```wgsl
 * const_assert arrayLength(&items) > 0;
 * ```
 */
export interface ConstAssertDecl extends BaseNode {
  kind: "ConstAssertDecl";
  condition: Expr;
}

/** Any WGSL type-syntax node. */
export type TypeNode = NamedType | ArrayType | BindingArrayType | PtrType;

/**
 * A named type, optionally parameterized.
 *
 * @example
 * ```wgsl
 * vec4<f32>
 * MyStruct
 * ```
 */
export interface NamedType extends BaseNode {
  kind: "NamedType";
  name: string;
  typeParams: TypeNode[];
}

/**
 * A runtime-sized or fixed-size array type.
 *
 * @example
 * ```wgsl
 * array<f32>
 * array<f32, 4>
 * ```
 */
export interface ArrayType extends BaseNode {
  kind: "ArrayType";
  element: TypeNode;
  size?: Expr;
}

/**
 * A binding array type.
 *
 * @example
 * ```wgsl
 * binding_array<texture_2d<f32>, 8>
 * ```
 */
export interface BindingArrayType extends BaseNode {
  kind: "BindingArrayType";
  element: TypeNode;
  size?: Expr;
}

/**
 * A pointer type.
 *
 * @example
 * ```wgsl
 * ptr<storage, f32, read>
 * ```
 */
export interface PtrType extends BaseNode {
  kind: "PtrType";
  addressSpace: string;
  pointeeType: TypeNode;
  accessMode?: string;
}

/** Any WGSL statement node, including local declaration statements. */
export type Stmt =
  | BlockStmt
  | ReturnStmt
  | IfStmt
  | ForStmt
  | WhileStmt
  | LoopStmt
  | BreakStmt
  | BreakIfStmt
  | ContinueStmt
  | DiscardStmt
  | AssignStmt
  | ExprStmt
  | SwitchStmt
  | VarDecl
  | LexicalDecl
  | ConstAssertDecl;

/**
 * A braced block of statements.
 *
 * @example
 * ```wgsl
 * {
 *   let x = 1;
 *   return x;
 * }
 * ```
 */
export interface BlockStmt extends BaseNode {
  kind: "BlockStmt";
  statements: Stmt[];
}

/**
 * A `return` statement.
 *
 * @example
 * ```wgsl
 * return color;
 * ```
 */
export interface ReturnStmt extends BaseNode {
  kind: "ReturnStmt";
  value?: Expr;
}

/**
 * An `if` statement with an optional `else` branch.
 *
 * @example
 * ```wgsl
 * if (x > 0) {
 *   return x;
 * } else {
 *   return -x;
 * }
 * ```
 */
export interface IfStmt extends BaseNode {
  kind: "IfStmt";
  condition: Expr;
  body: BlockStmt;
  else?: BlockStmt | IfStmt;
}

/**
 * A `for` loop statement.
 *
 * @example
 * ```wgsl
 * for (var i = 0; i < 10; i++) {
 *   sum += i;
 * }
 * ```
 */
export interface ForStmt extends BaseNode {
  kind: "ForStmt";
  init?: Stmt;
  condition?: Expr;
  update?: Stmt;
  body: BlockStmt;
}

/**
 * A `while` loop statement.
 *
 * @example
 * ```wgsl
 * while (i < 10) {
 *   i++;
 * }
 * ```
 */
export interface WhileStmt extends BaseNode {
  kind: "WhileStmt";
  condition: Expr;
  body: BlockStmt;
}

/**
 * A `loop` statement with an optional `continuing` block.
 *
 * @example
 * ```wgsl
 * loop {
 *   if (done) { break; }
 *   continuing {
 *     i++;
 *   }
 * }
 * ```
 */
export interface LoopStmt extends BaseNode {
  kind: "LoopStmt";
  body: BlockStmt;
  continuing?: BlockStmt;
}

/**
 * A `break` statement.
 *
 * @example
 * ```wgsl
 * break;
 * ```
 */
export interface BreakStmt extends BaseNode {
  kind: "BreakStmt";
}

/**
 * A `break if` statement.
 *
 * @example
 * ```wgsl
 * break if i > 10;
 * ```
 */
export interface BreakIfStmt extends BaseNode {
  kind: "BreakIfStmt";
  condition: Expr;
}

/**
 * A `continue` statement.
 *
 * @example
 * ```wgsl
 * continue;
 * ```
 */
export interface ContinueStmt extends BaseNode {
  kind: "ContinueStmt";
}

/**
 * A `discard` statement.
 *
 * @example
 * ```wgsl
 * discard;
 * ```
 */
export interface DiscardStmt extends BaseNode {
  kind: "DiscardStmt";
}

/**
 * An assignment statement.
 *
 * @example
 * ```wgsl
 * x = 1;
 * sum += i;
 * ```
 */
export interface AssignStmt extends BaseNode {
  kind: "AssignStmt";
  left: Expr;
  op: string;
  right?: Expr;
}

/**
 * A statement that evaluates an expression.
 *
 * @example
 * ```wgsl
 * foo();
 * ```
 */
export interface ExprStmt extends BaseNode {
  kind: "ExprStmt";
  expr: Expr;
}

/**
 * A `switch` statement.
 *
 * @example
 * ```wgsl
 * switch (x) {
 *   case 1 { a(); }
 *   default { b(); }
 * }
 * ```
 */
export interface SwitchStmt extends BaseNode {
  kind: "SwitchStmt";
  selector: Expr;
  cases: SwitchCaseClause[];
}

/**
 * A single `case` or `default` clause in a `switch` statement.
 *
 * @example
 * ```wgsl
 * case 1, 2 { a(); }
 * default { b(); }
 * ```
 */
export type SwitchSelector = DefaultSelector | ExprSelector;

/** A `default` selector inside a switch case clause. */
export interface DefaultSelector extends BaseNode {
  kind: "DefaultSelector";
}

/** An expression selector inside a switch case clause. */
export interface ExprSelector extends BaseNode {
  kind: "ExprSelector";
  expr: Expr;
}

/** A `case` or `default` clause inside a {@link SwitchStmt}. */
export interface SwitchCaseClause extends BaseNode {
  kind: "SwitchCaseClause";
  selectors: SwitchSelector[];
  body: BlockStmt;
}

/** Any WGSL expression node. */
export type Expr =
  | IdentExpr
  | LiteralExpr
  | BinaryExpr
  | UnaryExpr
  | CallExpr
  | IndexExpr
  | MemberExpr
  | ConstructExpr
  | BitcastExpr
  | ParenExpr;

/**
 * An identifier expression.
 *
 * @example
 * ```wgsl
 * color
 * myVar
 * ```
 */
export interface IdentExpr extends BaseNode {
  kind: "IdentExpr";
  name: string;
}

/**
 * A literal expression.
 *
 * @example
 * ```wgsl
 * 42
 * 3.14
 * true
 * ```
 */
export interface LiteralExpr extends BaseNode {
  kind: "LiteralExpr";
  literalKind: "int" | "float" | "bool";
  value: string;
}

/**
 * A binary expression.
 *
 * @example
 * ```wgsl
 * a + b
 * x && y
 * ```
 */
export interface BinaryExpr extends BaseNode {
  kind: "BinaryExpr";
  left: Expr;
  op: string;
  right: Expr;
}

/**
 * A unary expression.
 *
 * @example
 * ```wgsl
 * -x
 * !enabled
 * ```
 */
export interface UnaryExpr extends BaseNode {
  kind: "UnaryExpr";
  op: string;
  operand: Expr;
}

/**
 * A function call expression.
 *
 * @example
 * ```wgsl
 * saturate(color)
 * ```
 */
export interface CallExpr extends BaseNode {
  kind: "CallExpr";
  callee: IdentExpr | MemberExpr;
  args: Expr[];
}

/**
 * An index expression.
 *
 * @example
 * ```wgsl
 * values[i]
 * ```
 */
export interface IndexExpr extends BaseNode {
  kind: "IndexExpr";
  expr: Expr;
  index: Expr;
}

/**
 * A member access expression.
 *
 * @example
 * ```wgsl
 * color.rgba
 * ```
 */
export interface MemberExpr extends BaseNode {
  kind: "MemberExpr";
  expr: Expr;
  member: string;
}

/**
 * A type constructor expression.
 *
 * @example
 * ```wgsl
 * vec4<f32>(1.0, 0.0, 0.0, 1.0)
 * ```
 */
export interface ConstructExpr extends BaseNode {
  kind: "ConstructExpr";
  type: TypeNode;
  args: Expr[];
}

/**
 * A `bitcast` expression.
 *
 * @example
 * ```wgsl
 * bitcast<f32>(x)
 * ```
 */
export interface BitcastExpr extends BaseNode {
  kind: "BitcastExpr";
  type: TypeNode;
  expr: Expr;
}

/**
 * A parenthesized expression.
 *
 * @example
 * ```wgsl
 * (a + b) * c
 * ```
 */
export interface ParenExpr extends BaseNode {
  kind: "ParenExpr";
  expr: Expr;
}

/**
 * Create an empty WGSL module with every declaration index initialized.
 *
 * @returns A {@link Module} with no declarations.
 */
export function emptyModule(): Module {
  return {
    kind: "Module",
    declarations: [],
    enables: [],
    diagnostics: [],
    structs: [],
    functions: [],
    globalVars: [],
    aliases: [],
    values: [],
    overrides: [],
  };
}

/**
 * Rebuild the categorized declaration arrays on a module from `declarations`.
 *
 * @param module - Module whose declaration indexes should be refreshed.
 * @returns The same module instance after reindexing.
 */
export function reindexModule(module: Module): Module {
  module.enables = [];
  module.diagnostics = [];
  module.structs = [];
  module.functions = [];
  module.globalVars = [];
  module.aliases = [];
  module.values = [];
  module.overrides = [];

  for (const decl of module.declarations) {
    if (
      !Object.prototype.hasOwnProperty.call(MODULE_DECL_LIST_BY_KIND, decl.kind)
    ) {
      assertNever(decl as never);
    }
    const list = MODULE_DECL_LIST_BY_KIND[decl.kind];
    if (list) module[list].push(decl as never);
  }

  return module;
}

export function cloneModulePreservingReferences(module: Module): Module {
  return reindexModule(JSON.parse(JSON.stringify(module)) as Module);
}

export function assertNever(value: never): never {
  throw new Error(`unexpected AST kind: ${JSON.stringify(value)}`);
}
