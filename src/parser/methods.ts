import type {
  AliasDecl,
  Attribute,
  BindingArrayType,
  BlockStmt,
  ConstAssertDecl,
  LexicalDecl,
  Decl,
  Expr,
  FunctionDecl,
  Module,
  Parameter,
  Stmt,
  StructDecl,
  StructMember,
  SwitchCaseClause,
  TypeNode,
  VarDecl,
} from "../ast.js";
import type { Token } from "../lexer.js";
import type { ParseError } from "./shared.js";

declare module "./core.js" {
  interface Parser {
  parse(): Module;
  declaration(): Decl;
  enableDecl(start: Token): Decl;
  diagnosticDecl(start: Token): Decl;
  parseDiagnosticRule(): string;
  attributes(): Attribute[];
  functionDecl(attributes: Attribute[]): FunctionDecl;
  parameter(): Parameter;
  structDecl(attributes: Attribute[]): StructDecl;
  structMember(): StructMember;
  varDecl(attributes: Attribute[], requireSemicolon: boolean): VarDecl;
  constDecl(requireSemicolon: boolean): LexicalDecl;
  letDecl(requireSemicolon: boolean): LexicalDecl;
  aliasDecl(): AliasDecl;
  overrideDecl(attributes: Attribute[]): Decl;
  constAssertDecl(): ConstAssertDecl;
  typeSpec(): TypeNode;
  block(): BlockStmt & { spanTokenEnd?: Token };
  statement(): Stmt;
  returnStmt(): Stmt;
  ifStmt(): Stmt;
  forStmt(): Stmt;
  whileStmt(): Stmt;
  loopStmt(): Stmt;
  breakStmt(): Stmt;
  continueStmt(): Stmt;
  discardStmt(): Stmt;
  switchStmt(): Stmt;
  switchCase(): SwitchCaseClause;
  exprOrAssignStmt(): Stmt;
  expression(minPrec?: number, stopAtTemplateClose?: boolean): Expr;
  unary(): Expr;
  postfix(): Expr;
  primary(): Expr;
  looksLikeConstructor(): boolean;
  bitcastExpr(): Expr;
  expectSemicolon(): void;
  expectName(message: string): Token;
  expectIdentifierName(message: string): Token;
  expect(lexeme: string): Token;
  expectTemplateClose(): Token;
  splitTemplateCloseToken(): boolean;
  isTemplateClose(): boolean;
  match(lexeme: string): boolean;
  check(lexeme: string): boolean;
  advance(): Token;
  isAtEnd(): boolean;
  peek(offset?: number): Token;
  previous(): Token;
  error(message: string): ParseError;
}
}
