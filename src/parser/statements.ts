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
  IdentExpr,
  Parameter,
  Stmt,
  StructDecl,
  StructMember,
  SwitchCaseClause,
  TypeNode,
  VarDecl,
} from "../ast.js";
import type { Token } from "../lexer.js";
import { Parser } from "./core.js";
import {
  ASSIGN_OPS,
  PRECEDENCE,
  TYPE_KEYWORDS,
  UNARY_OPS,
  canBeIdentifierName,
  canBeName,
  canBeTypeName,
  spanFrom,
  type ParsedExpr,
} from "./shared.js";
import type {} from "./methods.js";

export function installParserStatementMethods(): void {
  Parser.prototype.block = function block(this: Parser): BlockStmt & { spanTokenEnd?: Token } {
    const start = this.expect("{");
    const statements: Stmt[] = [];
    while (!this.check("}") && !this.isAtEnd()) {
      const stmt = this.statement();
      statements.push(stmt);
    }
    this.expect("}");
    const block: BlockStmt & { spanTokenEnd?: Token } = { kind: "BlockStmt", statements, span: spanFrom(start, this.previous()) };
    block.spanTokenEnd = this.previous();
    return block;
  };

  Parser.prototype.statement = function statement(this: Parser): Stmt {
    switch (this.peek().lexeme) {
      case "return":
        return this.returnStmt();
      case "if":
        return this.ifStmt();
      case "for":
        return this.forStmt();
      case "while":
        return this.whileStmt();
      case "loop":
        return this.loopStmt();
      case "break":
        return this.breakStmt();
      case "continue":
        return this.continueStmt();
      case "discard":
        return this.discardStmt();
      case "switch":
        return this.switchStmt();
      case "var":
        return this.varDecl([], true);
      case "let":
        return this.letDecl(true);
      case "const":
        return this.constDecl(true);
      case "const_assert":
        return this.constAssertDecl();
      case "{":
        return this.block();
      default:
        return this.exprOrAssignStmt();
    }
  };

  Parser.prototype.returnStmt = function returnStmt(this: Parser): Stmt {
    const start = this.expect("return");
    let value: Expr | undefined;
    if (!this.check(";") && !this.check("}") && !this.isAtEnd()) value = this.expression();
    this.expectSemicolon();
    const node = { kind: "ReturnStmt" as const, span: spanFrom(start, this.previous()) };
    if (value) Object.assign(node, { value });
    return node as Stmt;
  };

  Parser.prototype.ifStmt = function ifStmt(this: Parser): Stmt {
    const start = this.expect("if");
    const condition = this.expression();
    const body = this.block();
    let elseStmt: BlockStmt | import("../ast.js").IfStmt | undefined;
    if (this.match("else")) elseStmt = this.check("if") ? (this.ifStmt() as import("../ast.js").IfStmt) : this.block();
    const node = { kind: "IfStmt" as const, condition, body, span: spanFrom(start, this.previous()) };
    if (elseStmt) Object.assign(node, { else: elseStmt });
    return node as Stmt;
  };

  Parser.prototype.forStmt = function forStmt(this: Parser): Stmt {
    const start = this.expect("for");
    this.expect("(");
    let init: Stmt | undefined;
    if (!this.check(";")) {
      this.inForHeader = true;
      init = this.statement();
      this.inForHeader = false;
    }
    this.expect(";");
    let condition: Expr | undefined;
    if (!this.check(";")) condition = this.expression();
    this.expect(";");
    let update: Stmt | undefined;
    if (!this.check(")")) {
      this.inForHeader = true;
      update = this.statement();
      this.inForHeader = false;
    }
    this.expect(")");
    const body = this.block();
    const node = { kind: "ForStmt" as const, body, span: spanFrom(start, this.previous()) };
    if (init) Object.assign(node, { init });
    if (condition) Object.assign(node, { condition });
    if (update) Object.assign(node, { update });
    return node as Stmt;
  };

  Parser.prototype.whileStmt = function whileStmt(this: Parser): Stmt {
    const start = this.expect("while");
    const condition = this.expression();
    const body = this.block();
    return { kind: "WhileStmt", condition, body, span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.loopStmt = function loopStmt(this: Parser): Stmt {
    const start = this.expect("loop");
    this.expect("{");
    const bodyStatements: Stmt[] = [];
    while (!this.check("}") && !this.check("continuing") && !this.isAtEnd()) bodyStatements.push(this.statement());
    const body: BlockStmt = { kind: "BlockStmt", statements: bodyStatements, span: spanFrom(start, this.previous()) };
    let continuing: BlockStmt | undefined;
    if (this.match("continuing")) continuing = this.block();
    this.expect("}");
    const node = { kind: "LoopStmt" as const, body, span: spanFrom(start, this.previous()) };
    if (continuing) Object.assign(node, { continuing });
    return node as Stmt;
  };

  Parser.prototype.breakStmt = function breakStmt(this: Parser): Stmt {
    const start = this.expect("break");
    if (this.match("if")) {
      const condition = this.expression();
      this.expectSemicolon();
      return { kind: "BreakIfStmt", condition, span: spanFrom(start, this.previous()) };
    }
    this.expectSemicolon();
    return { kind: "BreakStmt", span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.continueStmt = function continueStmt(this: Parser): Stmt {
    const start = this.expect("continue");
    this.expectSemicolon();
    return { kind: "ContinueStmt", span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.discardStmt = function discardStmt(this: Parser): Stmt {
    const start = this.expect("discard");
    this.expectSemicolon();
    return { kind: "DiscardStmt", span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.switchStmt = function switchStmt(this: Parser): Stmt {
    const start = this.expect("switch");
    const selector = this.expression();
    this.expect("{");
    const cases: SwitchCaseClause[] = [];
    while (!this.check("}") && !this.isAtEnd()) cases.push(this.switchCase());
    this.expect("}");
    return { kind: "SwitchStmt", selector, cases, span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.switchCase = function switchCase(this: Parser): SwitchCaseClause {
    const start = this.peek();
    let isDefault = false;
    let defaultFirst = false;
    const selectors: Expr[] = [];
    if (this.match("default")) {
      isDefault = true;
      defaultFirst = true;
      if (this.match(",")) {
        while (!this.check(":") && !this.check("{") && !this.isAtEnd()) {
          selectors.push(this.expression());
          if (!this.match(",")) break;
          if (this.check(":") || this.check("{")) break;
        }
      }
    } else {
      this.expect("case");
      while (!this.check(":") && !this.check("{") && !this.isAtEnd()) {
        if (this.match("default")) {
          isDefault = true;
        } else {
          selectors.push(this.expression());
        }
        if (!this.match(",")) break;
        if (this.check(":") || this.check("{")) break;
      }
    }
    // Naga accepts both `case 1: { ... }` and the WGSL grammar form
    // `case 1 { ... }`; default clauses follow the same rule.
    this.match(":");
    let body: BlockStmt;
    if (this.check("{")) {
      body = this.block();
    } else {
      const statements: Stmt[] = [];
      while (!this.check("case") && !this.check("default") && !this.check("}") && !this.isAtEnd()) statements.push(this.statement());
      body = { kind: "BlockStmt", statements, span: spanFrom(start, this.previous()) };
    }
    return { kind: "SwitchCaseClause", selectors, isDefault, defaultFirst, body, span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.exprOrAssignStmt = function exprOrAssignStmt(this: Parser): Stmt {
    const expr = this.expression();
    if (ASSIGN_OPS.has(this.peek().lexeme) || this.peek().lexeme === "++" || this.peek().lexeme === "--") {
      const op = this.advance().lexeme;
      let right: Expr | undefined;
      if (op !== "++" && op !== "--") right = this.expression();
      if (!this.inForHeader) this.expectSemicolon();
      const node = { kind: "AssignStmt" as const, left: expr, op, span: spanFrom((expr as ParsedExpr).spanTokenStart!, this.previous()) };
      if (right) Object.assign(node, { right });
      return node as Stmt;
    }
    if (!this.inForHeader) this.expectSemicolon();
    return { kind: "ExprStmt", expr, span: spanFrom((expr as ParsedExpr).spanTokenStart!, this.previous()) } as Stmt;
  };
}
