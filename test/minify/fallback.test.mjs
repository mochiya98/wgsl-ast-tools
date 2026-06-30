import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { minify } from "../../dist/es/index.js";

describe("fallback minifier mode", () => {
  test("falls back to token minify when AST parsing fails", () => {
    const source = `
    var k0 = 0u;
    loop {
      if (k0 >= K_DIM) { break; }
      var li = linear;
      loop {
        if (li >= TILE_ROWS * K_TILE) { break; }
        let tr = li / K_TILE;
        let tk = li - tr * K_TILE;
        li = li + 256u;
      }
      workgroupBarrier();
      var kk = 0u;
      loop {
        if (kk >= K_TILE) { break; }
  `;
    assert.throws(() => minify(source));
    const res = minify(source, { fallbackToTokenMinify: true });
    assert.equal(res.mode, "tokens");
    assert.equal(res.plan.renames.length, 0);
    assert.match(res.fallback.message, /expected|unexpected/i);
    assert.equal(
      res.code,
      " var k0=0u;loop{if k0>=K_DIM{break;}var li=linear;loop{if li>=TILE_ROWS*K_TILE{break;}li=li+256u;}workgroupBarrier();var kk=0u;loop{if kk>=K_TILE{break;}",
    );
  });

  test("token fallback applies literal normalization and constant folding to complete fragments", () => {
    const res = minify("let a = 0x000Fu; let b = 1 + 2 * 3; @", {
      fallbackToTokenMinify: true,
    });
    assert.equal(res.mode, "tokens");
    assert.equal(res.code, "let a=15u;let b=7;@");
    assert.equal(res.plan.normalizedLiterals, 1);
    assert.equal(res.plan.foldedConstants, 2);
  });

  test("token fallback handles invalid code spans, empty fragments, and protected semicolon boundaries", () => {
    const invalid = minify("let ok = 1; @ @", { fallbackToTokenMinify: true });
    assert.equal(invalid.mode, "tokens");
    assert.deepEqual(invalid.tokens.after.map((token) => token.lexeme), ["let", "ok", "=", "1", ";", "@", "@"]);

    const blank = minify("   ", { fallbackToTokenMinify: true });
    assert.equal(blank.mode, "tokens");
    assert.equal(blank.code, " ");

    const leadingOnly = minify("; let dead = 1; @", {
      fallbackToTokenMinify: true,
      keepTopLevelUnused: false,
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    });
    assert.equal(leadingOnly.code, ";let dead=1;@");

    const trailingOnly = minify("@ let dead = 1; ;", {
      fallbackToTokenMinify: true,
      keepTopLevelUnused: false,
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    });
    assert.equal(trailingOnly.code, "@let dead=1;;");
  });


  test("token fallback keeps boundary semicolons while rewriting adjacent braced fragments", () => {
    const options = {
      fallbackToTokenMinify: true,
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    };

    const leading = minify("; if (enabled) { keep(); } @", options);
    assert.equal(leading.mode, "tokens");
    assert.equal(leading.code, ";if(enabled){keep();}@");

    const trailing = minify("@ if (enabled) { keep(); } ;", options);
    assert.equal(trailing.mode, "tokens");
    assert.equal(trailing.code, "@if(enabled){keep();};");
  });

  test("token fallback preserves edge semicolons around invalid chunks", () => {
    const trailing = minify(">; ", { fallbackToTokenMinify: true });
    assert.equal(trailing.mode, "tokens");
    assert.equal(trailing.code, ">;");

    const leadingTrivia = minify(" ; @", { fallbackToTokenMinify: true });
    assert.equal(leadingTrivia.mode, "tokens");
    assert.equal(leadingTrivia.code, ";@");

    const leading = minify("; @", { fallbackToTokenMinify: true });
    assert.equal(leading.mode, "tokens");
    assert.equal(leading.code, ";@");

    const beforeFunction = minify(">;fn a(x: f32) -> f32 { return 3;} @", {
      fallbackToTokenMinify: true,
    });
    assert.equal(beforeFunction.mode, "tokens");
    assert.equal(beforeFunction.code, ">;fn a(b:f32)->f32{return 3;}@");
  });

  test("token fallback preserves interior semicolons when partial blocks cannot be AST-minified", () => {
    const res = minify(
      `loop {
  let tc = 9;
  a = v[c * (2u * 3)];
  b = v;`,
      { fallbackToTokenMinify: true },
    );
    assert.equal(res.mode, "tokens");
    assert.equal(res.code, "loop{let tc=9;a=v[c*6u];b=v;");
  });

  test("token fallback renames locals only for complete balanced function scopes", () => {
    const complete = minify(
      "fn f(long_name:i32){let local=long_name;return local;} @",
      {
        fallbackToTokenMinify: true,
      },
    );
    assert.equal(complete.code, "fn f(a:i32){let b=a;return b;}@");
    assert.deepEqual(
      complete.plan.renames.map((r) => r.from),
      ["long_name", "local"],
    );

    const incomplete = minify(
      "fn f(long_name:i32){let local=long_name;return local; @",
      {
        fallbackToTokenMinify: true,
      },
    );
    assert.equal(
      incomplete.code,
      "fn f(long_name:i32){let local=long_name;return local;@",
    );
    assert.equal(incomplete.plan.renames.length, 0);
  });

  test("token fallback removes redundant parens when exposed boundary tokens are unchanged", () => {
    const res = minify(
      "let first = (value); let middle = (value); let last = (value); @",
      {
        fallbackToTokenMinify: true,
      },
    );
    assert.equal(
      res.code,
      "let first=value;let middle=value;let last=value;@",
    );
    assert.equal(res.plan.removedRedundantParens, 3);
  });

  test("token fallback preserves required grouping in complete function before an incomplete fragment", () => {
    const source = `>;
fn helper(value: f32) -> f32 { return value / (1.0 + value); }
fn tail() { let y = 0;`;
    const res = minify(source, { fallbackToTokenMinify: true });
    assert.equal(res.mode, "tokens");
    assert.equal(
      res.code,
      ">;fn helper(a:f32)->f32{return a/(1.0+a);}fn tail(){let y=0;",
    );
  });

  test("token fallback preserves unbalanced block comment edges", () => {
    const trailing = minify("let value = 1 + 2; /* keep the rest", {
      fallbackToTokenMinify: true,
    });
    assert.equal(trailing.mode, "tokens");
    assert.equal(trailing.code, "let value=3;/* keep the rest");

    const leading = minify("comment   tail */ let value = 1 + 2;", {
      fallbackToTokenMinify: true,
    });
    assert.equal(leading.mode, "tokens");
    assert.equal(leading.code, "comment   tail */ let value=3;");
  });

  test("token fallback preserves prefixes before unbalanced block comment terminators", () => {
    const leading = minify(
      "head/* remove one */middle/* remove two */tail */ let value = 1 + 2;",
      { fallbackToTokenMinify: true },
    );
    assert.equal(leading.mode, "tokens");
    assert.equal(leading.code, "head/* remove one */middle/* remove two */tail */ let value=3;");
  });

  test("token fallback preserves suffixes after unbalanced block comment openers", () => {
    const trailing = minify(
      "let value = 1 + 2;/* remove one */let other = 4;/* remove two *//* keep   the   rest let tail = 3 + 4;",
      { fallbackToTokenMinify: true },
    );
    assert.equal(trailing.mode, "tokens");
    assert.equal(
      trailing.code,
      "let value=3;let other=4;/* keep   the   rest let tail = 3 + 4;",
    );

    const nestedCommentLikeSuffix = minify(
      "let value = 1 + 2; /* head /* remove one */ middle /* remove two */ tail",
      { fallbackToTokenMinify: true },
    );
    assert.equal(nestedCommentLikeSuffix.mode, "tokens");
    assert.equal(
      nestedCommentLikeSuffix.code,
      "let value=3;/* head /* remove one */ middle /* remove two */ tail",
    );
  });

  test("token fallback preserves trailing line comments without a newline", () => {
    const simple = minify("let a = 3; @ // assign ", {
      fallbackToTokenMinify: true,
    });
    assert.equal(simple.mode, "tokens");
    assert.equal(simple.code, "let a=3;@// assign ");

    const withBlockComments = minify(
      "let a = 3;/* remove one */let b = 4;/* remove two */@// keep ",
      { fallbackToTokenMinify: true },
    );
    assert.equal(withBlockComments.mode, "tokens");
    assert.equal(withBlockComments.code, "let a=3;let b=4;@// keep ");
  });

  test("uses AST minify when fallback mode receives valid WGSL", () => {
    const res = minify(
      "fn f(long_name: i32) -> i32 { return long_name + 1; }",
      {
        fallbackToTokenMinify: true,
      },
    );
    assert.equal(res.mode, "ast");
    assert.equal(res.code, "fn f(a:i32)->i32{return a+1;}");
  });
  test("token fallback removes unused only inside complete brace-enclosed block scopes", () => {
    const helper = minify("fn helper(){let dead=1;} @", {
      fallbackToTokenMinify: true,
    });
    assert.equal(helper.code, "fn helper(){}@");
    assert.equal(helper.plan.removedUnused, 1);

    const semicolonOnly = minify("let dead=1; const_assert true; @", {
      fallbackToTokenMinify: true,
    });
    assert.equal(semicolonOnly.code, "let dead=1;const_assert true;@");
    assert.equal(semicolonOnly.plan.removedUnused, 0);

    const incompleteBlock = minify("fn f(){let dead=1; @", {
      fallbackToTokenMinify: true,
    });
    assert.equal(incompleteBlock.code, "fn f(){let dead=1;@");
    assert.equal(incompleteBlock.plan.removedUnused, 0);
  });


  test("token fallback preserves root-scope locals across braced fragments", () => {
    const res = minify(
      "let tSize = params.n; if (cSize >= params.total) { return; } let tileRow = tile / tSize; @",
      {
        fallbackToTokenMinify: true,
        renameLocals: false,
        foldConstants: false,
        normalizeLiterals: false,
        removeRedundantParens: false,
      },
    );

    assert.equal(res.mode, "tokens");
    assert.equal(
      res.code,
      "let tSize=params.n;if(cSize>=params.total){return;}let tileRow=tile/tSize;@",
    );
    assert.equal(res.plan.removedUnused, 0);
  });

  test("token fallback preserves an exposed module fragment rather than pruning across unknown boundaries", () => {
    const res = minify("@ let dead = 1; @compute @workgroup_size(1) fn main(){}", {
      fallbackToTokenMinify: true,
      keepTopLevelUnused: false,
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    });

    assert.equal(res.mode, "tokens");
    assert.equal(res.code, "@let dead=1;@compute@workgroup_size(1)fn main(){}");
    assert.equal(res.plan.removedUnused, 0);
  });

  test("token fallback keeps statement-list root locals even when keepTopLevelUnused is false", () => {
    const res = minify("let root = 1; if (enabled) { let nested = 2; } @", {
      fallbackToTokenMinify: true,
      keepTopLevelUnused: false,
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    });

    assert.equal(res.mode, "tokens");
    assert.equal(res.code, "let root=1;if(enabled){}@");
    assert.equal(res.plan.removedUnused, 1);
  });

  test("token fallback still prunes nested locals inside statement-list blocks", () => {
    const res = minify(
      "if (cSize >= params.total) { let dead = params.n; return; } @",
      {
        fallbackToTokenMinify: true,
        renameLocals: false,
        foldConstants: false,
        normalizeLiterals: false,
        removeRedundantParens: false,
      },
    );

    assert.equal(res.mode, "tokens");
    assert.equal(res.code, "if(cSize>=params.total){return;}@");
    assert.equal(res.plan.removedUnused, 1);
  });

  test("token fallback preserves loop-body locals at a trailing loop boundary", () => {
    const options = {
      fallbackToTokenMinify: true,
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    };

    const trailingLoop = minify("fn f(){loop{let step=1;}", options);
    assert.equal(trailingLoop.mode, "tokens");
    assert.equal(trailingLoop.code, "fn f(){loop{let step=1;}");
    assert.equal(trailingLoop.plan.removedUnused, 0);

    const closedLoop = minify("fn f(){loop{let step=1;}} @", options);
    assert.equal(closedLoop.mode, "tokens");
    assert.equal(closedLoop.code, "fn f(){loop{}}@");
    assert.equal(closedLoop.plan.removedUnused, 1);
  });

  test("token fallback removes const_asserts and cascading unused items inside complete blocks", () => {
    const res = minify("fn helper(){const_assert true;const keep=1+2;let dead=keep;} @", {
      fallbackToTokenMinify: true,
      renameLocals: false,
    });
    assert.equal(res.code, "fn helper(){}@");
    assert.equal(res.plan.foldedConstants, 2);
    assert.equal(res.plan.removedUnused, 3);
  });

});
