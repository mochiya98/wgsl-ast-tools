import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { minifyTokens, OPERATOR_LEXEMES, tokenize, WGSL_KEYWORDS, WGSL_TYPE_KEYWORDS } from "../../dist/es/index.js";
import { minifyTokenFallback } from "../../dist/es/minify/tokens.js";
import { firstTokenLexeme, lastTokenLexeme, needsSpaceBetweenLexemes, tokenBoundarySpace } from "../../dist/es/internal/token-boundary.js";


function assertBoundary(left, right, expected) {
  const label = `${JSON.stringify(left)} + ${JSON.stringify(right)}`;
  assert.equal(needsSpaceBetweenLexemes(left, right), expected, label);
  assert.equal(tokenBoundarySpace(left, right), expected ? " " : "", label);
}

const NUMBER_LITERAL_PATTERNS = [
  "0",
  "123",
  "42i",
  "42u",
  "42li",
  "42lu",
  "0b1010",
  "0B1010u",
  "0o77",
  "0O77i",
  "0x1F",
  "0X1fu",
  "1.",
  ".5",
  "1.5",
  "1e10",
  "1E+10",
  "1e-10",
  "1.5e-3",
  "3.14f",
  "1h",
  "1lf",
  ".5e+1h",
  "3e1lf",
  "0x1.",
  "0x1p2",
  "0x1P-2",
  "0x1.fp+2",
  "0x1.8p+2h",
  "0x1.8p+2lf",
];

describe("tokens and token minifier", () => {
  test("reports lexer positions across leading newlines and preserves token spans after trivia", () => {
    const tokens = tokenize(" \n\tlet value = 1;");
    assert.equal(tokens[0].lexeme, "let");
    assert.deepEqual(tokens[0].span.start, { line: 2, column: 2, offset: 3 });

    let decimalErr;
    try {
      tokenize("\nlet value = 1e+;");
    } catch (err) {
      decimalErr = err;
    }
    assert.match(decimalErr.message, /expected exponent digit at 2:/);
    assert.equal(decimalErr.name, "LexError");
    assert.equal(decimalErr.position.line, 2);

    assert.throws(
      () => tokenize("let value = 0x1p;"),
      /expected exponent digit/,
    );

    assert.equal(tokenize(".")[0].lexeme, ".");
  });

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
      " let first=value;let second=value;@",
    );
  });

  test("reports token boundaries and outer lexemes for encoder/minifier helpers", () => {
    assert.equal(needsSpaceBetweenLexemes("let", "value"), true);
    assert.equal(needsSpaceBetweenLexemes("value", "+"), false);
    assert.equal(needsSpaceBetweenLexemes("", "value"), false);
    assert.equal(tokenBoundarySpace("return", "value"), " ");
    assert.equal(tokenBoundarySpace("-", undefined), "");
    assert.equal(tokenBoundarySpace(undefined, "value"), "");
    assert.equal(firstTokenLexeme("  /* trivia */ vec4<f32>"), "vec4");
    assert.equal(firstTokenLexeme("  /* trivia only */"), undefined);
    assert.equal(firstTokenLexeme("#"), undefined);
    assert.equal(lastTokenLexeme("  let value = vec4<f32>(1);  "), ";");
    assert.equal(lastTokenLexeme("  /* trivia only */"), undefined);
    assert.equal(lastTokenLexeme("#"), undefined);
  });

  test("token boundaries cover every identifier-like token pattern", () => {
    const identifierLikeLefts = [
      ...WGSL_KEYWORDS,
      ...WGSL_TYPE_KEYWORDS,
      "userIdent",
      "_private",
      "π_value",
    ];
    const identifierPartRights = ["a", "Z", "_", "0", "π"];

    for (const left of identifierLikeLefts) {
      assert.equal(tokenize(left)[0]?.lexeme, left, `${left} should be a single identifier-like token`);
      for (const right of identifierPartRights) assertBoundary(left, right, true);
      for (const right of ["+", ".", "-"]) assertBoundary(left, right, false);
    }
  });

  test("token boundaries cover every numeric literal token pattern", () => {
    for (const literal of NUMBER_LITERAL_PATTERNS) {
      assert.equal(tokenize(literal)[0]?.lexeme, literal, `${literal} should be a single numeric token`);
      assertBoundary(literal, "0", true);
      assertBoundary(literal, ".", true);
      assertBoundary(literal, "+", false);
    }

    for (const [left, right] of [
      ["1", "e2"],
      ["1", "E+2"],
      ["1.", "e-2"],
      [".5", "f"],
      ["1", "h"],
      ["1", "lf"],
      ["1", "i"],
      ["1", "u"],
      ["1", "li"],
      ["1", "lu"],
      ["0", "x"],
      ["0", "X1"],
      ["0", "b"],
      ["0", "o"],
      ["0x1", "p2"],
      ["0x1", "P-2"],
      ["0x1.", "p+2"],
      ["0x1p2", "f"],
      ["0b1", "u"],
      ["0o7", "i"],
    ]) {
      assertBoundary(left, right, true);
    }

    for (const [left, right] of [
      ["1u", "value"],
      ["1i", "_next"],
      ["1h", "value"],
      ["1lf", "value"],
      ["0x1p2f", "value"],
      ["0b1u", "value"],
      ["0o7i", "value"],
    ]) {
      assertBoundary(left, right, false);
    }
  });

  test("token boundaries cover every operator and comment-start compound pattern", () => {
    const operatorSet = new Set(OPERATOR_LEXEMES);
    const compoundBoundaries = [];

    for (const lexeme of OPERATOR_LEXEMES) {
      for (let split = 1; split < lexeme.length; split++) {
        const prefix = lexeme.slice(0, split);
        if (operatorSet.has(prefix)) compoundBoundaries.push([prefix, lexeme.slice(split), lexeme]);
      }
    }
    compoundBoundaries.push(["/", "/", "//"], ["/", "*", "/*"]);

    assert.ok(compoundBoundaries.length > 0, "expected operator/comment compound boundaries");
    for (const [left, right, joined] of compoundBoundaries) {
      assertBoundary(left, right, true);
      assert.equal(tokenize(`${left} ${right}`).filter((token) => token.kind !== "eof").length, 2);
      if (joined !== "//" && joined !== "/*") assert.equal(tokenize(joined)[0]?.lexeme, joined);
    }

    for (const operator of OPERATOR_LEXEMES) assertBoundary(operator, "identifier", false);
    assertBoundary(".", "5", true);
    assertBoundary(".", "identifier", false);
  });

  test("token fallback keeps token metadata around protected comment edges", () => {
    const line = minifyTokenFallback("let before = 1; // keep open chunk");
    assert.equal(line.code, "let before=1;// keep open chunk");
    assert.deepEqual(
      line.tokens.after.map((token) => token.lexeme),
      ["let", "before", "=", "1", ";"],
    );

    const closed = minifyTokenFallback("comment prefix */\nlet after = 2;");
    assert.equal(closed.code, "comment prefix */ let after=2;");
    const afterToken = closed.tokens.after.find((token) => token.lexeme === "after");
    assert.equal(afterToken?.span.start.line, 1);
    assert.ok(afterToken?.span.start.column > 1);

    const unterminated = minifyTokenFallback("let before = 1; /* keep open chunk");
    assert.equal(unterminated.code, "let before=1;/* keep open chunk");
    assert.deepEqual(
      unterminated.tokens.before.map((token) => token.lexeme),
      ["let", "before", "=", "1", ";"],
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
