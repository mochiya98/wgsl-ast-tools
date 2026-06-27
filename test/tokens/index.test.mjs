import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { minifyTokens, tokenize } from "../../dist/es/index.js";

describe("tokens and token minifier", () => {
  test("tokenizes nested comments", () => {
    const toks = tokenize("/* a /* b */ c */ fn main(){}");
    assert.equal(toks.filter((t) => t.lexeme === "fn").length, 1);
  });

  test("token minifier removes trivia without merging valid adjacent tokens", () => {
    assert.equal(
      minifyTokens("return value; var k0 = 0u;"),
      "return value;var k0=0u;",
    );
    assert.equal(
      minifyTokens("x - - y; x & & y; x / * y"),
      "x- -y;x& &y;x/ *y",
    );
  });

  test("token minifier preserves required trailing boundary space for chunks", () => {
    assert.equal(minifyTokens("let "), "let ");
    assert.equal(minifyTokens("let ") + minifyTokens("hoge = 3"), "let hoge=3");
    assert.equal(minifyTokens("return ") + minifyTokens("1"), "return 1");
    assert.equal(minifyTokens("x - ") + minifyTokens("- y"), "x- -y");
    assert.equal(minifyTokens("x; "), "x;");
  });

  test("token minifier preserves required leading boundary space for chunks", () => {
    assert.equal(minifyTokens("let") + minifyTokens(" hoge = 3"), "let hoge=3");
    assert.equal(minifyTokens("return") + minifyTokens(" 1"), "return 1");
    assert.equal(minifyTokens("x -") + minifyTokens(" - y"), "x- -y");
  });

  test("token minifier keeps pure trivia chunks as token boundaries", () => {
    assert.equal(
      minifyTokens("let") + minifyTokens(" ") + minifyTokens("hoge = 3"),
      "let hoge=3",
    );
    assert.equal(
      minifyTokens("x -") + minifyTokens(" ") + minifyTokens("- y"),
      "x- -y",
    );
  });

  test("token minifier preserves template close before assignment boundaries", () => {
    const source = "const v: vec2<i32> = vec2(1, 2);";
    assert.equal(minifyTokens(source), "const v:vec2<i32>=vec2(1,2);");
    assert.equal(
      minifyTokens("const v: vec2<i32> ") + minifyTokens("= vec2(1, 2);"),
      "const v:vec2<i32> =vec2(1,2);",
    );
    assert.equal(
      minifyTokens("const v: vec2<i32>") + minifyTokens(" = vec2(1, 2);"),
      "const v:vec2<i32> =vec2(1,2);",
    );
  });

  test("token minifier preserves statement separators across independently minified chunks", () => {
    assert.equal(minifyTokens("; var x = 1;"), ";var x=1;");
    assert.equal(
      minifyTokens("fn a(x: f32) -> f32 { return 3;};>"),
      "fn a(b:f32)->f32{return 3;};>",
    );

    const chunks = [
      "var<workgroup> A: array<f16, 16",
      ">; ",
      "var<workgroup> B: array<f16, 16",
      ">; ",
    ];
    assert.equal(
      chunks.map((chunk) => minifyTokens(chunk)).join(""),
      "var<workgroup>A:array<f16,16>;var<workgroup>B:array<f16,16>;",
    );
  });

  test("token minifier removes complete line comments while preserving token boundaries", () => {
    assert.equal(
      minifyTokens("// not */ a block comment\nlet value = 1;"),
      " let value=1;",
    );
    assert.equal(
      minifyTokens("// remove this complete line comment\nlet a = 3;"),
      " let a=3;",
    );
  });

  test("token minifier ignores semicolons in trivia for fallback fragment safety", () => {
    assert.equal(
      minifyTokens("/* ; */ let first = (value); let second = (value); @"),
      " let first=(value);let second=value;@",
    );
  });
});

test("ports Naga lexer token cases", () => {
  const punct = tokenize("+ - * / ( ) { } [ ] , . : ; @").map((t) => t.lexeme);
  assert.deepEqual(punct, [
    "+",
    "-",
    "*",
    "/",
    "(",
    ")",
    "{",
    "}",
    "[",
    "]",
    ",",
    ".",
    ":",
    ";",
    "@",
    "",
  ]);

  const ops = tokenize(
    "== != <= >= && || << >> -> ++ -- += -= *= /= %= &= |= ^= <<= >>=",
  )
    .filter((t) => t.kind !== "eof")
    .map((t) => t.lexeme);
  assert.deepEqual(ops, [
    "==",
    "!=",
    "<=",
    ">=",
    "&&",
    "||",
    "<<",
    ">>",
    "->",
    "++",
    "--",
    "+=",
    "-=",
    "*=",
    "/=",
    "%=",
    "&=",
    "|=",
    "^=",
    "<<=",
    ">>=",
  ]);

  const nums = [
    "123",
    "0x1F",
    "0b1010",
    "0o77",
    "1.5",
    "1e10",
    "1.5e-3",
    "42u",
    "42i",
    "42lu",
    "42li",
    "3.14f",
    "1h",
    "1lf",
    "3e1lf",
    "0xFFu",
  ];
  for (const n of nums) assert.equal(tokenize(n)[0].lexeme, n);
});
