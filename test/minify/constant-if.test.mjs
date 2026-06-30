import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { minify, parse } from "../../dist/es/index.js";

const stableOptions = {
  renameLocals: false,
  foldConstants: false,
  normalizeLiterals: false,
  removeRedundantParens: false,
};

function minifyFunctionBody(body, options = stableOptions) {
  return minify(`fn f(){${body}}`, options).code;
}

function assertMinifiedBody(source, expected) {
  const actual = minifyFunctionBody(source);
  assert.equal(actual, expected, source);
  parse(expected);
}

describe("constant if remove-unused minification", () => {
  test("simplifies literal true and false if statements across else variants", () => {
    const cases = [
      ["if(true){hit();}", "fn f(){hit();}"],
      ["if((true)){hit();}", "fn f(){hit();}"],
      ["if(false){miss();}", "fn f(){}"],
      ["if((false)){miss();}", "fn f(){}"],
      ["if(true){hit();}else{miss();}", "fn f(){hit();}"],
      ["if(false){miss();}else{hit();}", "fn f(){hit();}"],
      ["if(true){hit();}else if(true){miss();}", "fn f(){hit();}"],
      ["if(false){miss();}else if(true){hit();}", "fn f(){hit();}"],
      ["if(false){miss();}else if(false){alsoMiss();}else{hit();}", "fn f(){hit();}"],
      ["if(false){miss();}else if(cond){keep();}", "fn f(){if (cond){keep();}}"],
      ["if(false){miss();}else if(cond){keep();}else{}", "fn f(){if (cond){keep();}}"],
      ["if(cond){keep();}else if(true){hit();}", "fn f(){if (cond){keep();}else{hit();}}"],
      ["if(cond){keep();}else if(false){miss();}", "fn f(){if (cond){keep();}}"],
      ["if(cond){keep();}else if(false){miss();}else{hit();}", "fn f(){if (cond){keep();}else{hit();}}"],
      ["if(cond){keep();}else if(false){miss();}else if(true){hit();}", "fn f(){if (cond){keep();}else{hit();}}"],
      ["if(cond){keep();}else if(false){miss();}else if(other){alsoKeep();}", "fn f(){if (cond){keep();}else if (other){alsoKeep();}}"],
    ];

    for (const [source, expected] of cases) {
      assertMinifiedBody(source, expected);
    }
  });

  test("preserves selected branch scope when direct let or const bindings remain", () => {
    const cases = [
      ["if(true){let x=1;_=x;}tail();", "fn f(){{let x=1;_=x;}tail();}"],
      ["if(false){miss();}else{const x=1;_=x;}tail();", "fn f(){{const x=1;_=x;}tail();}"],
      ["if(true){let x=1;_=x;}let x=2;_=x;", "fn f(){{let x=1;_=x;}let x=2;_=x;}"],
      ["if(false){miss();}else{const x=1;_=x;}let x=2;_=x;", "fn f(){{const x=1;_=x;}let x=2;_=x;}"],
    ];

    for (const [source, expected] of cases) {
      assertMinifiedBody(source, expected);
    }
  });

  test("removes empty scope-preservation blocks left after DCE", () => {
    const cases = [
      ["if(true){let x=1;}tail();", "fn f(){tail();}"],
      ["if(false){miss();}else{const x=1;}tail();", "fn f(){tail();}"],
    ];

    for (const [source, expected] of cases) {
      assertMinifiedBody(source, expected);
    }
  });

  test("removes literal false while statements", () => {
    const cases = [
      ["while(false){miss();}", "fn f(){}"],
      ["while((false)){miss();}", "fn f(){}"],
      ["while(false){miss();}hit();", "fn f(){hit();}"],
      ["while(true){keep();}", "fn f(){while (true){keep();}}"],
      ["while(cond){keep();}", "fn f(){while (cond){keep();}}"],
    ];

    for (const [source, expected] of cases) {
      assertMinifiedBody(source, expected);
    }
  });

  test("removes while conditions produced by constant folding", () => {
    const cases = [
      "fn f(){while(true&&false){miss();}hit();}",
      "fn f(){while(2>3){miss();}hit();}",
      "fn f(){while((2>3)){miss();}hit();}",
      "fn f(){const b=false;while(b){miss();}hit();}",
    ];

    for (const source of cases) {
      const folded = minify(source, { renameLocals: false });
      assert.equal(folded.code, "fn f(){hit();}", source);
      assert.ok(folded.plan.foldedConstants >= 1, source);
      assert.ok(folded.plan.removedUnused >= 1, source);
    }
  });

  test("simplifies if conditions produced by constant folding", () => {
    const cases = [
      ["fn f(){if(true||false){hit();}else{miss();}}", "fn f(){hit();}"],
      ["fn f(){if(true&&false){miss();}else{hit();}}", "fn f(){hit();}"],
      ["fn f(){if(3>2){hello();}}", "fn f(){hello();}"],
      ["fn f(){if((2>3)){miss();}else{hit();}}", "fn f(){hit();}"],
      ["fn f(){const b=true;if(b){hello();}else{miss();}}", "fn f(){hello();}"],
      ["fn f(){const b=false;if(b){miss();}else{hit();}}", "fn f(){hit();}"],
    ];

    for (const [source, expected] of cases) {
      const folded = minify(source, { renameLocals: false });
      assert.equal(folded.code, expected, source);
      assert.ok(folded.plan.foldedConstants >= 1, source);
      assert.ok(folded.plan.removedUnused >= 1, source);
    }
  });


  test("folds local constants through nested lexical scopes", () => {
    const res = minify(
      "fn f(){ const outer = 1; { const inner = outer + 2; let value = inner; _ = value; } }",
      { renameLocals: false },
    );

    assert.equal(res.code, "fn f(){{let value=3;_=value;}}");
    assert.equal(res.plan.foldedConstants, 3);
    assert.equal(res.plan.removedUnused, 2);
  });

  test("does not make longer bool folds when the folded condition is not removable", () => {
    const cases = [
      ["fn f(){while(3>2){keep();}}", "fn f(){while 3>2{keep();}}"],
      ["fn f(){const b=true;while(b){keep();}}", "fn f(){const b=true;while b{keep();}}"],
      ["fn f(){for(;2>3;){miss();}hit();}", "fn f(){for(;2>3;){miss();}hit();}"],
      ["fn f(){loop{continuing{break if 3>2;}}}", "fn f(){loop{continuing{break if 3>2;}}}"],
    ];

    for (const [source, expected] of cases) {
      const folded = minify(source, { renameLocals: false });
      assert.equal(folded.code, expected, source);
      assert.equal(folded.plan.foldedConstants, 0, source);
    }
  });

  test("does not make longer removable condition folds when unused cleanup is disabled", () => {
    const cases = [
      ["fn f(){if(3>2){hello();}}", "fn f(){if 3>2{hello();}}"],
      ["fn f(){const b=true;if(b){hello();}}", "fn f(){const b=true;if b{hello();}}"],
      ["fn f(){while(2>3){miss();}hit();}", "fn f(){while 2>3{miss();}hit();}"],
      ["fn f(){const b=false;while(b){miss();}hit();}", "fn f(){const b=false;while b{miss();}hit();}"],
      ["const_assert 3>2;", "const_assert 3>2;"],
    ];

    for (const [source, expected] of cases) {
      const folded = minify(source, {
        renameLocals: false,
        removeUnused: false,
      });
      assert.equal(folded.code, expected, source);
      assert.equal(folded.plan.foldedConstants, 0, source);
      assert.equal(folded.plan.removedUnused, 0, source);
    }
  });

  test("token fallback simplifies complete standalone if fragments across variants", () => {
    const options = { ...stableOptions, fallbackToTokenMinify: true };
    const prefixes = [
      ["", ""],
      ["} ", "}"],
    ];
    const shapes = [
      ["if(true){hit();}", "hit();"],
      ["if(false){miss();}", ""],
      ["if(true){hit();} else {miss();}", "hit();"],
      ["if(false){miss();} else {hit();}", "hit();"],
      ["if(true){hit();} else if(true){miss();}", "hit();"],
      ["if(false){miss();} else if(true){hit();}", "hit();"],
      ["if(false){miss();} else if(false){miss2();} else {hit();}", "hit();"],
      ["if(cond){keep();} else if(false){miss();}", "if(cond){keep();}"],
      ["if(cond){keep();} else if(true){hit();}", "if(cond){keep();}else{hit();}"],
      ["while(false){miss();}", ""],
      ["while((false)){miss();}", ""],
      ["while(false){miss();} hit();", "hit();"],
      ["while(true){keep();}", "while(true){keep();}"],
    ];

    for (const [prefix, expectedPrefix] of prefixes) {
      for (const [shape, expectedShape] of shapes) {
        const source = `${prefix}${shape} @`;
        const expected = `${expectedPrefix}${expectedShape}@`;
        const res = minify(source, options);
        assert.equal(res.mode, "tokens");
        assert.equal(res.code, expected, source);
      }
    }
  });

  test("token fallback leaves incomplete or detached else-if fragments unsimplified", () => {
    const options = { ...stableOptions, fallbackToTokenMinify: true };
    const cases = [
      ["if(true){hit(); @", "if(true){hit();@"],
      ["if(true){hit();} else @", "if(true){hit();}else@"],
      ["if(false){miss();} else @", "if(false){miss();}else@"],
      ["prefix } else if(true){hit();} @", "prefix}else if(true){hit();}@"],
      ["prefix } else if(false){miss();} else {hit();} @", "prefix}else if(false){miss();}else{hit();}@"],
      ["prefix } else if(true){hit(); @", "prefix}else if(true){hit();@"],
      ["prefix } else if(false){miss();} else {hit(); @", "prefix}else if(false){miss();}else{hit();@"],
    ];

    for (const [source, expected] of cases) {
      const res = minify(source, options);
      assert.equal(res.mode, "tokens");
      assert.equal(res.code, expected, source);
      assert.equal(res.plan.removedUnused, 0, source);
    }
  });

  test("token fallback preserves required spaces around removed constant false fragments", () => {
    const cases = [
      ["left if(false){} right @", "left right@"],
      ["left while(false){} right @", "left right@"],
    ];

    for (const [source, expected] of cases) {
      const res = minify(source, {
        ...stableOptions,
        fallbackToTokenMinify: true,
      });
      assert.equal(res.mode, "tokens");
      assert.equal(res.code, expected);
    }
  });
});
