import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { Parser, encode, parse, tokenize } from "../../dist/es/index.js";

describe("parser regressions", () => {
  test("reports token and parser errors and splits template-close operators", () => {
    assert.throws(() => tokenize("#"), /unexpected character/);
    assert.throws(() => tokenize("0x"), /expected hexadecimal digit/);

    parse(
      "fn f(){var x:array<vec2<i32>>=array<vec2<i32>,1>();var y:array<i32>=array<i32,1>();}",
    );
    parse(";;;");

    const splitParser = new Parser(tokenize(">>="));
    assert.equal(splitParser.splitTemplateCloseToken(), true);
    assert.equal(splitParser.peek().lexeme, ">");
    assert.equal(splitParser.peek(1).lexeme, ">=");

    const noSplitParser = new Parser(tokenize("fn"));
    assert.equal(noSplitParser.splitTemplateCloseToken(), false);
    assert.throws(() => parse("alias A = array<i32;"), /expected '>'/);

    const emptyParser = new Parser(tokenize(""));
    assert.equal(emptyParser.previous().kind, "eof");

    const parser = new Parser(tokenize("fn"));
    assert.equal(parser.isTemplateClose(), false);
    parser.advance();
    assert.equal(parser.peek(99).kind, "eof");
    assert.equal(parser.previous().lexeme, "fn");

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
});
