import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { collectMinifyPlan, minify } from "../../dist/es/index.js";
import { errorMessage } from "../../dist/es/minify/plan.js";

describe("minifier regressions", () => {
  test("records parser fallback reasons and handles non-Error failures", () => {
    assert.throws(() => minify("@"), /expected attribute name/);
    const fallback = minify("@", { fallbackToTokenMinify: true });
    assert.equal(fallback.mode, "tokens");
    assert.match(fallback.fallback.message, /expected attribute name/);

    assert.throws(
      () => minify("@", { fallbackToTokenMinify: false }),
      /expected attribute name/,
    );
    assert.equal(errorMessage("string failure"), "string failure");

    assert.equal(minify(";", { fallbackToTokenMinify: true }).mode, "tokens");
    assert.equal(
      minify(";fn f(){}", { fallbackToTokenMinify: true }).mode,
      "tokens",
    );
    assert.equal(collectMinifyPlan("fn f(){}").renames.length, 0);
  });

  test("renames colliding local bindings while leaving underscore bindings alone", () => {
    const res = minify(
      "fn f(a:i32,long_name:i32)->i32{let _=long_name;let b=a;var i=0;for(;true;){}for(var _=0;_<1;_++){}for(i=0;i<1;i++){}return b+long_name;}",
    );
    assert.equal(
      res.code,
      "fn f(a:i32,b:i32)->i32{let _=b;let c=a;var d=0;for(;true;){}for(var _=0;_<1;_++){}for(d=0;d<1;d++){}return c+b;}",
    );
    assert.deepEqual(
      res.plan.renames.map((r) => r.from),
      ["long_name", "b", "i"],
    );

    const manyLocals = Array.from(
      { length: 120 },
      (_, i) => `let local_${i}=0;`,
    ).join("");
    const many = minify(`fn many(){${manyLocals}}`);
    assert.ok(many.plan.renames.some((r) => r.to.length > 1));
  });

  test("folds only conservative constants and normalizes supported literals", () => {
    const res = minify(
      `
      fn f()->bool{
        let div = 8 / 2;
        let a = 1 & 3;
        let b = 1 | 2;
        let c = 1 ^ 3;
        let d = 1 << 2;
        let e = 8 >> 1;
        let f = 8 >> 129;
        let g = 1 << 129;
        let h = 2147483647i + 1i;
        let i = 1u - 2u;
        let j = -1u;
        let k = true == false;
        let l = true != false;
        let m = true & false;
        let n = 0 == 1;
        let int_ne = 1 != 2;
        let lt = 1 < 2;
        let gt = 2 > 1;
        let le = 1 <= 1;
        let ge = 1 >= 1;
        let bool_or = true || false;
        let bool_or_false = false || false;
        let badop = 1 && 2;
        let o = 1 % 0;
        let p = !unknown;
        let q = 0o10;
        let r = 0x1p0;
        let s = 1h;
        let t = 1.0;
        let u = 1e3;
        let v = .5000;
        let vz = 0.5000;
        let zz = .0;
        let w = 000.000e+000f;
        return k || l;
      }
    `,
      { renameLocals: false },
    );
    assert.equal(res.mode, "ast");
    assert.match(res.code, /let div=4;/);
    assert.match(res.code, /let a=1;/);
    assert.match(res.code, /let b=3;/);
    assert.match(res.code, /let c=2;/);
    assert.match(res.code, /let d=4;/);
    assert.match(res.code, /let e=4;/);
    assert.match(res.code, /let f=8>>129;/);
    assert.match(res.code, /let g=1<<129;/);
    assert.match(res.code, /let h=2147483647i\+1i;/);
    assert.match(res.code, /let i=1u-2u;/);
    assert.match(res.code, /let j=-1u;/);
    assert.match(res.code, /let k=false;/);
    assert.match(res.code, /let l=true;/);
    assert.match(res.code, /let m=true&false;/);
    assert.match(res.code, /let n=0==1;/);
    assert.match(res.code, /let int_ne=true;/);
    assert.match(res.code, /let lt=1<2;/);
    assert.match(res.code, /let gt=2>1;/);
    assert.match(res.code, /let le=true;/);
    assert.match(res.code, /let ge=true;/);
    assert.match(res.code, /let bool_or=true;/);
    assert.match(res.code, /let bool_or_false=false;/);
    assert.match(res.code, /let badop=1&&2;/);
    assert.match(res.code, /let o=1%0;/);
    assert.match(res.code, /let p=!unknown;/);
    assert.match(res.code, /let q=8;/);
    assert.match(res.code, /let r=0x1p0;/);
    assert.match(res.code, /let s=1h;/);
    assert.match(res.code, /let t=1.0;/);
    assert.match(res.code, /let u=1e3;/);
    assert.match(res.code, /let v=.5;/);
    assert.match(res.code, /let vz=.5;/);
    assert.match(res.code, /let zz=.0;/);
    assert.match(res.code, /let w=0e0f;/);
  });
});
