import type {
  AliasDecl,
  Attribute,
  BindingArrayType,
  ConstAssertDecl,
  LexicalDecl,
  Decl,
  Expr,
  FunctionDecl,
  Parameter,
  StructDecl,
  StructMember,
  TypeNode,
  VarDecl,
} from "../ast.js";
import type { Token } from "../lexer.js";
import type { ParserContext } from "./core.js";
import { parseExpression } from "./expressions.js";
import { parseSeparatedList } from "./lists.js";
import { parseBlock } from "./statements.js";
import { assignIfDefined, canBeTypeName, spanFrom } from "./shared.js";
import {
  advance,
  error,
  expect,
  expectIdentifierName,
  expectName,
  expectSemicolon,
  expectTemplateClose,
  isAtEnd,
  isTemplateClose,
  match,
  peek,
  previous,
} from "./tokens.js";

type DeclParser = (p: ParserContext, attrs: Attribute[], start: Token) => Decl;

const DECL_PARSERS = {
  enable: (p, _attrs, start) => parseEnableDecl(p, start),
  diagnostic: (p, _attrs, start) => parseDiagnosticDecl(p, start),
  fn: (p, attrs) => parseFunctionDecl(p, attrs),
  struct: (p, attrs) => parseStructDecl(p, attrs),
  var: (p, attrs) => parseVarDecl(p, attrs, true),
  const: (p) => parseConstDecl(p, true),
  let: (p) => parseLetDecl(p, true),
  alias: (p) => parseAliasDecl(p),
  override: (p, attrs) => parseOverrideDecl(p, attrs),
  const_assert: (p) => parseConstAssertDecl(p),
} satisfies Record<string, DeclParser>;

export function parseDeclaration(p: ParserContext): Decl {
  const attrs = parseAttributes(p);
  const t = peek(p);
  const parser = DECL_PARSERS[t.lexeme as keyof typeof DECL_PARSERS];
  if (!parser)
    throw error(
      p,
      `unexpected token ${JSON.stringify(t.lexeme)}, expected declaration`,
    );
  return parser(p, attrs, t);
}

export function parseEnableDecl(p: ParserContext, start: Token): Decl {
  expect(p, "enable");
  const extensions = parseSeparatedList(p, {
    end: ";",
    allowEmpty: true,
    parseItem: () => expectName(p, "expected enable extension").lexeme,
  });
  expectSemicolon(p);
  return { kind: "EnableDecl", extensions, span: spanFrom(start, previous(p)) };
}

export function parseDiagnosticDecl(p: ParserContext, start: Token): Decl {
  expect(p, "diagnostic");
  let severity = "";
  let rule = "";
  if (match(p, "(")) {
    severity = expectName(p, "expected diagnostic severity").lexeme;
    match(p, ",");
    rule = parseDiagnosticRule(p);
    expect(p, ")");
  } else {
    severity = expectName(p, "expected diagnostic severity").lexeme;
    match(p, ",");
    rule = parseDiagnosticRule(p);
  }
  expectSemicolon(p);
  return {
    kind: "DiagnosticDecl",
    severity,
    rule,
    span: spanFrom(start, previous(p)),
  };
}

export function parseDiagnosticRule(p: ParserContext): string {
  const parts: string[] = [];
  while (!checkDiagnosticRuleEnd(p)) {
    const tok = advance(p);
    if (tok.lexeme !== ",") parts.push(tok.lexeme);
  }
  return parts.join("");
}

function checkDiagnosticRuleEnd(p: ParserContext): boolean {
  return peek(p).lexeme === ")" || peek(p).lexeme === ";" || isAtEnd(p);
}

export function parseAttributes(p: ParserContext): Attribute[] {
  const attrs: Attribute[] = [];
  while (match(p, "@")) {
    const start = previous(p);
    const name = expectName(p, "expected attribute name");
    const args: Expr[] = [];
    if (match(p, "(")) {
      args.push(
        ...parseSeparatedList(p, {
          end: ")",
          parseItem: () => parseExpression(p),
        }),
      );
      expect(p, ")");
    }
    attrs.push({
      kind: "Attribute",
      name: name.lexeme,
      args,
      span: spanFrom(start, previous(p)),
    });
  }
  return attrs;
}

export function parseFunctionDecl(
  p: ParserContext,
  attributes: Attribute[],
): FunctionDecl {
  const start = expect(p, "fn");
  const name = expectIdentifierName(p, "expected function name");
  expect(p, "(");
  const params = parseSeparatedList(p, {
    end: ")",
    parseItem: () => parseParameter(p),
  });
  expect(p, ")");
  const returnAttrs: Attribute[] = [];
  let returnType: TypeNode | undefined;
  if (match(p, "->")) {
    returnAttrs.push(...parseAttributes(p));
    returnType = parseTypeSpec(p);
  }
  const body = parseBlock(p);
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
}

export function parseParameter(p: ParserContext): Parameter {
  const attrs = parseAttributes(p);
  const name = expectIdentifierName(p, "expected parameter name");
  expect(p, ":");
  const type = parseTypeSpec(p);
  return {
    kind: "Parameter",
    name: name.lexeme,
    type,
    attributes: attrs,
    span: spanFrom(name, previous(p)),
  };
}

export function parseStructDecl(
  p: ParserContext,
  attributes: Attribute[],
): StructDecl {
  const start = expect(p, "struct");
  const name = expectIdentifierName(p, "expected struct name");
  expect(p, "{");
  const members: StructMember[] = [];
  while (peek(p).lexeme !== "}" && !isAtEnd(p)) {
    members.push(parseStructMember(p));
    match(p, ",");
    match(p, ";");
  }
  expect(p, "}");
  return {
    kind: "StructDecl",
    name: name.lexeme,
    members,
    attributes,
    span: spanFrom(start, previous(p)),
  };
}

export function parseStructMember(p: ParserContext): StructMember {
  const attrs = parseAttributes(p);
  const name = expectIdentifierName(p, "expected struct member name");
  expect(p, ":");
  const type = parseTypeSpec(p);
  return {
    kind: "StructMember",
    name: name.lexeme,
    type,
    attributes: attrs,
    span: spanFrom(name, previous(p)),
  };
}

interface BindingTail {
  type?: TypeNode;
  init?: Expr;
}

function parseBindingTail(
  p: ParserContext,
  initializer: "required" | "optional",
): BindingTail {
  const tail: BindingTail = {};
  if (match(p, ":")) tail.type = parseTypeSpec(p);
  if (initializer === "required") {
    expect(p, "=");
    tail.init = parseExpression(p);
  } else if (match(p, "=")) {
    tail.init = parseExpression(p);
  }
  return tail;
}

export function parseVarDecl(
  p: ParserContext,
  attributes: Attribute[],
  requireSemicolon: boolean,
): VarDecl {
  const start = expect(p, "var");
  let addressSpace: string | undefined;
  let accessMode: string | undefined;
  if (match(p, "<")) {
    addressSpace = expectName(p, "expected address space").lexeme;
    if (match(p, ","))
      accessMode = expectName(p, "expected access mode").lexeme;
    expectTemplateClose(p);
  }
  const name = expectIdentifierName(p, "expected variable name");
  const { type, init } = parseBindingTail(p, "optional");
  if (requireSemicolon) expectSemicolon(p);
  let node: VarDecl = {
    kind: "VarDecl",
    name: name.lexeme,
    attributes,
    span: spanFrom(start, previous(p)),
  };
  node = assignIfDefined(node, "type", type);
  node = assignIfDefined(node, "init", init);
  node = assignIfDefined(node, "addressSpace", addressSpace);
  node = assignIfDefined(node, "accessMode", accessMode);
  return node;
}

function parseLexicalDecl(
  p: ParserContext,
  keyword: "const" | "let",
  isConst: boolean,
  requireSemicolon: boolean,
): LexicalDecl {
  const start = expect(p, keyword);
  const name = expectIdentifierName(
    p,
    isConst ? "expected constant name" : "expected let binding name",
  );
  const { type, init } = parseBindingTail(p, "required");
  if (requireSemicolon) expectSemicolon(p);
  const node: LexicalDecl = {
    kind: "LexicalDecl",
    name: name.lexeme,
    init: init!,
    isConst,
    span: spanFrom(start, previous(p)),
  };
  return assignIfDefined(node, "type", type) as LexicalDecl;
}

export function parseConstDecl(
  p: ParserContext,
  requireSemicolon: boolean,
): LexicalDecl {
  return parseLexicalDecl(p, "const", true, requireSemicolon);
}

export function parseLetDecl(
  p: ParserContext,
  requireSemicolon: boolean,
): LexicalDecl {
  return parseLexicalDecl(p, "let", false, requireSemicolon);
}

export function parseAliasDecl(p: ParserContext): AliasDecl {
  const start = expect(p, "alias");
  const name = expectIdentifierName(p, "expected alias name");
  expect(p, "=");
  const type = parseTypeSpec(p);
  expectSemicolon(p);
  return {
    kind: "AliasDecl",
    name: name.lexeme,
    type,
    span: spanFrom(start, previous(p)),
  };
}

export function parseOverrideDecl(
  p: ParserContext,
  attributes: Attribute[],
): Decl {
  const start = expect(p, "override");
  const name = expectIdentifierName(p, "expected override name");
  const { type, init } = parseBindingTail(p, "optional");
  expectSemicolon(p);
  const node = {
    kind: "OverrideDecl" as const,
    name: name.lexeme,
    attributes,
    span: spanFrom(start, previous(p)),
  };
  assignIfDefined(node, "type", type);
  assignIfDefined(node, "init", init);
  return node as Decl;
}

export function parseConstAssertDecl(p: ParserContext): ConstAssertDecl {
  const start = expect(p, "const_assert");
  const hasParen = match(p, "(");
  const condition = parseExpression(p);
  if (hasParen) expect(p, ")");
  expectSemicolon(p);
  return {
    kind: "ConstAssertDecl",
    condition,
    span: spanFrom(start, previous(p)),
  };
}

type TypeTemplateParam =
  | "type"
  | "optionalSize"
  | "addressSpace"
  | "optionalAccessMode";

type TypeTemplateSpec = { optionalTemplateOpen?: boolean } & (
  | {
      keyword: "array";
      kind: "ArrayType";
      params: readonly ["type", "optionalSize"];
    }
  | {
      keyword: "binding_array";
      kind: "BindingArrayType";
      params: readonly ["type", "optionalSize"];
    }
  | {
      keyword: "ptr";
      kind: "PtrType";
      params: readonly ["addressSpace", "type", "optionalAccessMode"];
    }
);

const TYPE_TEMPLATE_SPECS = {
  array: {
    keyword: "array",
    kind: "ArrayType",
    params: ["type", "optionalSize"],
    optionalTemplateOpen: true,
  },
  binding_array: {
    keyword: "binding_array",
    kind: "BindingArrayType",
    params: ["type", "optionalSize"],
  },
  ptr: {
    keyword: "ptr",
    kind: "PtrType",
    params: ["addressSpace", "type", "optionalAccessMode"],
  },
} as const satisfies Record<string, TypeTemplateSpec>;

interface ParsedTypeTemplateParts {
  element?: TypeNode;
  pointeeType?: TypeNode;
  addressSpace?: string;
  accessMode?: string;
  size?: Expr;
}

export function parseTypeSpec(p: ParserContext): TypeNode {
  const tok = peek(p);
  const template =
    TYPE_TEMPLATE_SPECS[tok.lexeme as keyof typeof TYPE_TEMPLATE_SPECS];
  if (template) return parseTypeTemplate(p, template);

  if (canBeTypeName(tok)) return parseNamedType(p);

  throw error(p, "expected type");
}

function parseTypeTemplate(p: ParserContext, spec: TypeTemplateSpec): TypeNode {
  const start = advance(p);
  if (spec.optionalTemplateOpen && !match(p, "<")) {
    return {
      kind: "NamedType",
      name: spec.keyword,
      typeParams: [],
      span: spanFrom(start, start),
    };
  }
  if (!spec.optionalTemplateOpen) expect(p, "<");

  const parts: ParsedTypeTemplateParts = {};
  for (let i = 0; i < spec.params.length; i++) {
    const param = spec.params[i]!;
    parseTypeTemplateParam(p, param, parts, i > 0);
  }
  expectTemplateClose(p);

  if (spec.kind === "ArrayType") {
    const node: TypeNode = {
      kind: "ArrayType",
      element: parts.element!,
      span: spanFrom(start, previous(p)),
    };
    return assignIfDefined(node, "size", parts.size) as TypeNode;
  }
  if (spec.kind === "BindingArrayType") {
    const node: BindingArrayType = {
      kind: "BindingArrayType",
      element: parts.element!,
      span: spanFrom(start, previous(p)),
    };
    return assignIfDefined(node, "size", parts.size) as BindingArrayType;
  }

  const node = {
    kind: "PtrType" as const,
    addressSpace: parts.addressSpace!,
    pointeeType: parts.pointeeType!,
    span: spanFrom(start, previous(p)),
  };
  return assignIfDefined(node, "accessMode", parts.accessMode) as TypeNode;
}

function parseTypeTemplateParam(
  p: ParserContext,
  param: TypeTemplateParam,
  parts: ParsedTypeTemplateParts,
  needsSeparator: boolean,
): void {
  if (param === "optionalSize") {
    if (match(p, ",") && !isTemplateClose(p)) {
      parts.size = parseExpression(p, 0, true);
      match(p, ",");
    }
    return;
  }

  if (param === "optionalAccessMode") {
    if (match(p, ",") && !isTemplateClose(p)) {
      parts.accessMode = expectName(p, "expected access mode").lexeme;
      match(p, ",");
    }
    return;
  }

  if (needsSeparator) expect(p, ",");
  if (param === "type") {
    const type = parseTypeSpec(p);
    if (parts.addressSpace !== undefined) parts.pointeeType = type;
    else parts.element = type;
  } else {
    parts.addressSpace = expectName(p, "expected address space").lexeme;
  }
}

function parseNamedType(p: ParserContext): TypeNode {
  const start = advance(p);
  const typeParams: TypeNode[] = [];
  if (match(p, "<")) {
    typeParams.push(
      ...parseSeparatedList(p, {
        end: ">",
        parseItem: () => parseTypeSpec(p),
        stopAtTemplateClose: true,
      }),
    );
    expectTemplateClose(p);
  }
  return {
    kind: "NamedType",
    name: start.lexeme,
    typeParams,
    span: spanFrom(start, previous(p)),
  };
}
