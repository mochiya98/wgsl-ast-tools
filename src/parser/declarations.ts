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

export function installParserDeclarationMethods(): void {
  Parser.prototype.declaration = function declaration(this: Parser): Decl {
    const attrs = this.attributes();
    const t = this.peek();
    switch (t.lexeme) {
      case "enable":
        return this.enableDecl(t);
      case "diagnostic":
        return this.diagnosticDecl(t);
      case "fn":
        return this.functionDecl(attrs);
      case "struct":
        return this.structDecl(attrs);
      case "var":
        return this.varDecl(attrs, true);
      case "const":
        return this.constDecl(true);
      case "let":
        return this.letDecl(true);
      case "alias":
        return this.aliasDecl();
      case "override":
        return this.overrideDecl(attrs);
      case "const_assert":
        return this.constAssertDecl();
      default:
        throw this.error(`unexpected token ${JSON.stringify(t.lexeme)}, expected declaration`);
    }
  };

  Parser.prototype.enableDecl = function enableDecl(this: Parser, start: Token): Decl {
    this.expect("enable");
    const extensions: string[] = [];
    while (!this.check(";") && !this.isAtEnd()) {
      if (this.match(",")) continue;
      const name = this.expectName("expected enable extension");
      extensions.push(name.lexeme);
    }
    this.expectSemicolon();
    return { kind: "EnableDecl", extensions, span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.diagnosticDecl = function diagnosticDecl(this: Parser, start: Token): Decl {
    this.expect("diagnostic");
    let severity = "";
    let rule = "";
    if (this.match("(")) {
      severity = this.expectName("expected diagnostic severity").lexeme;
      this.match(",");
      rule = this.parseDiagnosticRule();
      this.expect(")");
    } else {
      severity = this.expectName("expected diagnostic severity").lexeme;
      this.match(",");
      rule = this.parseDiagnosticRule();
    }
    this.expectSemicolon();
    return { kind: "DiagnosticDecl", severity, rule, span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.parseDiagnosticRule = function parseDiagnosticRule(this: Parser): string {
    const parts: string[] = [];
    while (!this.check(")") && !this.check(";") && !this.isAtEnd()) {
      const tok = this.advance();
      if (tok.lexeme !== ",") parts.push(tok.lexeme);
    }
    return parts.join("");
  };

  Parser.prototype.attributes = function attributes(this: Parser): Attribute[] {
    const attrs: Attribute[] = [];
    while (this.match("@")) {
      const start = this.previous();
      const name = this.expectName("expected attribute name");
      const args: Expr[] = [];
      if (this.match("(")) {
        while (!this.check(")") && !this.isAtEnd()) {
          args.push(this.expression());
          if (!this.match(",")) break;
        }
        this.expect(")");
      }
      attrs.push({ kind: "Attribute", name: name.lexeme, args, span: spanFrom(start, this.previous()) });
    }
    return attrs;
  };

  Parser.prototype.functionDecl = function functionDecl(this: Parser, attributes: Attribute[]): FunctionDecl {
    const start = this.expect("fn");
    const name = this.expectIdentifierName("expected function name");
    this.expect("(");
    const params: Parameter[] = [];
    while (!this.check(")") && !this.isAtEnd()) {
      params.push(this.parameter());
      if (!this.match(",")) break;
    }
    this.expect(")");
    const returnAttrs: Attribute[] = [];
    let returnType: TypeNode | undefined;
    if (this.match("->")) {
      returnAttrs.push(...this.attributes());
      returnType = this.typeSpec();
    }
    const body = this.block();
    const node: FunctionDecl = {
      kind: "FunctionDecl",
      name: name.lexeme,
      params,
      returnAttrs,
      attributes,
      body,
      span: spanFrom(start, body.spanTokenEnd!),
    };
    if (returnType) node.returnType = returnType;
    return node;
  };

  Parser.prototype.parameter = function parameter(this: Parser): Parameter {
    const attrs = this.attributes();
    const name = this.expectIdentifierName("expected parameter name");
    this.expect(":");
    const type = this.typeSpec();
    return { kind: "Parameter", name: name.lexeme, type, attributes: attrs, span: spanFrom(name, this.previous()) };
  };

  Parser.prototype.structDecl = function structDecl(this: Parser, attributes: Attribute[]): StructDecl {
    const start = this.expect("struct");
    const name = this.expectIdentifierName("expected struct name");
    this.expect("{");
    const members: StructMember[] = [];
    while (!this.check("}") && !this.isAtEnd()) {
      members.push(this.structMember());
      this.match(",");
      this.match(";");
    }
    this.expect("}");
    return { kind: "StructDecl", name: name.lexeme, members, attributes, span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.structMember = function structMember(this: Parser): StructMember {
    const attrs = this.attributes();
    const name = this.expectIdentifierName("expected struct member name");
    this.expect(":");
    const type = this.typeSpec();
    return { kind: "StructMember", name: name.lexeme, type, attributes: attrs, span: spanFrom(name, this.previous()) };
  };

  Parser.prototype.varDecl = function varDecl(this: Parser, attributes: Attribute[], requireSemicolon: boolean): VarDecl {
    const start = this.expect("var");
    let addressSpace: string | undefined;
    let accessMode: string | undefined;
    if (this.match("<")) {
      addressSpace = this.expectName("expected address space").lexeme;
      if (this.match(",")) accessMode = this.expectName("expected access mode").lexeme;
      this.expectTemplateClose();
    }
    const name = this.expectIdentifierName("expected variable name");
    let type: TypeNode | undefined;
    let init: Expr | undefined;
    if (this.match(":")) type = this.typeSpec();
    if (this.match("=")) init = this.expression();
    if (requireSemicolon && !this.inForHeader) this.expectSemicolon();
    const node: VarDecl = { kind: "VarDecl", name: name.lexeme, attributes, span: spanFrom(start, this.previous()) };
    if (type) node.type = type;
    if (init) node.init = init;
    if (addressSpace) node.addressSpace = addressSpace;
    if (accessMode) node.accessMode = accessMode;
    return node;
  };

  Parser.prototype.constDecl = function constDecl(this: Parser, requireSemicolon: boolean): LexicalDecl {
    const start = this.expect("const");
    const name = this.expectIdentifierName("expected constant name");
    let type: TypeNode | undefined;
    if (this.match(":")) type = this.typeSpec();
    this.expect("=");
    const init = this.expression();
    if (requireSemicolon && !this.inForHeader) this.expectSemicolon();
    const node: LexicalDecl = { kind: "LexicalDecl", name: name.lexeme, init, isConst: true, span: spanFrom(start, this.previous()) };
    if (type) node.type = type;
    return node;
  };

  Parser.prototype.letDecl = function letDecl(this: Parser, requireSemicolon: boolean): LexicalDecl {
    const start = this.expect("let");
    const name = this.expectIdentifierName("expected let binding name");
    let type: TypeNode | undefined;
    if (this.match(":")) type = this.typeSpec();
    this.expect("=");
    const init = this.expression();
    if (requireSemicolon && !this.inForHeader) this.expectSemicolon();
    const node: LexicalDecl = { kind: "LexicalDecl", name: name.lexeme, init, isConst: false, span: spanFrom(start, this.previous()) };
    if (type) node.type = type;
    return node;
  };

  Parser.prototype.aliasDecl = function aliasDecl(this: Parser): AliasDecl {
    const start = this.expect("alias");
    const name = this.expectIdentifierName("expected alias name");
    this.expect("=");
    const type = this.typeSpec();
    this.expectSemicolon();
    return { kind: "AliasDecl", name: name.lexeme, type, span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.overrideDecl = function overrideDecl(this: Parser, attributes: Attribute[]): Decl {
    const start = this.expect("override");
    const name = this.expectIdentifierName("expected override name");
    let type: TypeNode | undefined;
    let init: Expr | undefined;
    if (this.match(":")) type = this.typeSpec();
    if (this.match("=")) init = this.expression();
    this.expectSemicolon();
    const node = { kind: "OverrideDecl" as const, name: name.lexeme, attributes, span: spanFrom(start, this.previous()) };
    if (type) Object.assign(node, { type });
    if (init) Object.assign(node, { init });
    return node as Decl;
  };

  Parser.prototype.constAssertDecl = function constAssertDecl(this: Parser): ConstAssertDecl {
    const start = this.expect("const_assert");
    const hasParen = this.match("(");
    const condition = this.expression();
    if (hasParen) this.expect(")");
    this.expectSemicolon();
    return { kind: "ConstAssertDecl", condition, span: spanFrom(start, this.previous()) };
  };

  Parser.prototype.typeSpec = function typeSpec(this: Parser): TypeNode {
    const tok = this.peek();
    if (tok.lexeme === "array") {
      const start = this.advance();
      if (!this.match("<")) return { kind: "NamedType", name: "array", typeParams: [], span: spanFrom(start, start) };
      const element = this.typeSpec();
      let size: Expr | undefined;
      if (this.match(",")) {
        if (!this.isTemplateClose()) {
          size = this.expression(0, true);
          this.match(",");
        }
      }
      this.expectTemplateClose();
      const node: TypeNode = { kind: "ArrayType", element, span: spanFrom(start, this.previous()) };
      if (size) (node as import("../ast.js").ArrayType).size = size;
      return node;
    }

    if (tok.lexeme === "binding_array") {
      const start = this.advance();
      this.expect("<");
      const element = this.typeSpec();
      let size: Expr | undefined;
      if (this.match(",")) size = this.expression(0, true);
      this.expectTemplateClose();
      const node: BindingArrayType = { kind: "BindingArrayType", element, span: spanFrom(start, this.previous()) };
      if (size) node.size = size;
      return node;
    }

    if (tok.lexeme === "ptr") {
      const start = this.advance();
      this.expect("<");
      const addressSpace = this.expectName("expected address space").lexeme;
      this.expect(",");
      const pointeeType = this.typeSpec();
      let accessMode: string | undefined;
      if (this.match(",")) accessMode = this.expectName("expected access mode").lexeme;
      this.expectTemplateClose();
      const node = { kind: "PtrType" as const, addressSpace, pointeeType, span: spanFrom(start, this.previous()) };
      if (accessMode) Object.assign(node, { accessMode });
      return node as TypeNode;
    }

    if (canBeTypeName(tok)) {
      const start = this.advance();
      const typeParams: TypeNode[] = [];
      if (this.match("<")) {
        while (!this.isTemplateClose() && !this.isAtEnd()) {
          typeParams.push(this.typeSpec());
          if (!this.match(",")) break;
          if (this.isTemplateClose()) break;
        }
        this.expectTemplateClose();
      }
      return { kind: "NamedType", name: start.lexeme, typeParams, span: spanFrom(start, this.previous()) };
    }

    throw this.error("expected type");
  };
}
