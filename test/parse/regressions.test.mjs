import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  advance,
  createParserContext,
  encode,
  encodeStatementListFragment,
  expectTemplateClose,
  isTemplateClose,
  parse,
  parseFragment,
  parseStatementListFragment,
  peek,
  previous,
  tokenize,
} from "../../dist/es/index.js";

describe("parser regressions", () => {
  test("reports token and parser errors and splits template-close operators", () => {
    assert.throws(() => tokenize("#"), /unexpected character/);
    assert.throws(() => tokenize("0x"), /expected hexadecimal digit/);

    parse(
      "fn f(){var x:array<vec2<i32>>=array<vec2<i32>,1>();var y:array<i32>=array<i32,1>();}",
    );
    parse(";;;");

    const splitParser = createParserContext(tokenize(">>="));
    assert.equal(expectTemplateClose(splitParser).lexeme, ">");
    assert.equal(peek(splitParser).lexeme, ">=");

    const noSplitParser = createParserContext(tokenize("fn"));
    assert.throws(() => expectTemplateClose(noSplitParser), /expected '>'/);
    assert.throws(() => parse("alias A = array<i32;"), /expected '>'/);

    const emptyParser = createParserContext(tokenize(""));
    assert.equal(previous(emptyParser).kind, "eof");

    const parser = createParserContext(tokenize("fn"));
    assert.equal(isTemplateClose(parser), false);
    advance(parser);
    assert.equal(peek(parser, 99).kind, "eof");
    assert.equal(previous(parser).lexeme, "fn");

    assert.throws(() => parse("enable f16"), /expected ';'/);
    assert.throws(() => parse("alias A = ;"), /expected type/);
    assert.throws(
      () => parse("var<private> fn: i32;"),
      /expected variable name/,
    );
  });

  test("accepts permissive directive and switch-case forms used by Naga fixtures", () => {
    const ast = parse(`
      enable , f16;
      diagnostic off,derivative_uniformity;
      fn f(x:i32)->i32{
        switch x {
          default, 0, 1: return 1;
          default, 2, : return 2;
          case 1: return 3;
        }
      }
    `);
    assert.equal(ast.enables[0].extensions[0], "f16");
    assert.equal(ast.diagnostics[0].severity, "off");
    const out = encode(ast, { minify: true }).trim();
    assert.match(out, /default,0,1:/);
    assert.match(out, /default,2:/);
    assert.match(out, /case 1:/);
  });

  test("rejects a parenthesized expression as a call target", () => {
    assert.throws(
      () => parse("fn f(){(a + b)();}"),
      /expected call target/,
    );
  });

  test("parses explicit module and statement-list fragments", () => {
    const module = parseFragment("fn f(){}", { kind: "module" });
    assert.equal(module.kind, "Module");
    assert.equal(module.functions[0].name, "f");

    const block = parseFragment("let value = 1; value += 2; ;", { kind: "statementList" });
    assert.equal(block.kind, "BlockStmt");
    assert.equal(block.statements.length, 2);
    assert.equal(
      encodeStatementListFragment(block, { minify: true }).trim(),
      "let value=1;value+=2;",
    );

    const empty = parseStatementListFragment(" ; ; ");
    assert.equal(empty.statements.length, 0);
    assert.ok(empty.span);
  });

  test("encodes statement-list fragments with both pretty and minified separators", () => {
    const statements = parseFragment("let x = 1; let y = x + 1;", { kind: "statementList" });

    assert.equal(
      encodeStatementListFragment(statements),
      "let x = 1;\nlet y = x + 1;\n",
    );
    assert.equal(
      encodeStatementListFragment(statements, { minify: true }),
      "let x=1;let y=x+1;",
    );
  });
});
