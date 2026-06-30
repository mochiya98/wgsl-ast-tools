import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { collectMinifyPlan, minify, parse } from "../../dist/es/index.js";
import { errorMessage } from "../../dist/es/minify/plan.js";

const ident = (name) => ({ kind: "IdentExpr", name });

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

  test("preserves explicit parentheses when redundant paren removal is disabled", () => {
    const source = "fn f(a:f32,b:f32,c:f32)->f32{return (a+b)*(c);}";
    const options = {
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
      removeUnused: false,
    };

    const fromSource = minify(source, options);
    assert.equal(fromSource.code, "fn f(a:f32,b:f32,c:f32)->f32{return (a+b)*(c);}");
    assert.equal(fromSource.plan.removedRedundantParens, 0);

    const fromAst = minify(parse(source), options);
    assert.equal(fromAst.code, "fn f(a:f32,b:f32,c:f32)->f32{return (a+b)*(c);}");
    assert.equal(fromAst.plan.removedRedundantParens, 0);
  });

  test("renames colliding local bindings while leaving underscore bindings alone", () => {
    const res = minify(
      "fn f(a:i32,long_name:i32)->i32{let _=long_name;let b=a;var i=0;for(;true;){}for(var _=0;_<1;_++){}for(i=0;i<1;i++){}return b+long_name;}",
      { removeUnused: false },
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
    const many = minify(`fn many(){${manyLocals}}`, { removeUnused: false });
    assert.ok(many.plan.renames.some((r) => r.to.length > 1));
  });

  test("covers control-flow and constant-folding edge cases", () => {
    const control = minify(
      "fn f(){if(cond){hit();}else{} if(1){kept();}}",
      { renameLocals: false, foldConstants: false, normalizeLiterals: false, removeRedundantParens: false, removeUnused: true },
    );
    assert.equal(control.code, "fn f(){if (cond){hit();}if (1){kept();}}");
    const typed = minify(`
      const BAD_BOOL: bool = 1;
      const BAD_VEC: vec2<i32> = 1;
      const BAD_SUFFIX: u32 = 1i;
      const BAD_RANGE: u32 = -1;
      const CYCLIC_A = CYCLIC_B;
      const CYCLIC_B = CYCLIC_A;

      fn f() -> bool {
        let bool_mixed = true == 1;
        let unsigned_left_fail = -1 + 1u;
        let unsigned_right_fail = 1u + -1;
        if (1) { keep(); }
        return false;
      }
    `, { renameLocals: false, removeUnused: false });

    assert.match(typed.code, /const BAD_BOOL:bool=1;/);
    assert.match(typed.code, /const BAD_VEC:vec2<i32>=1;/);
    assert.match(typed.code, /const BAD_SUFFIX:u32=1i;/);
    assert.match(typed.code, /const BAD_RANGE:u32=-1;/);
    assert.match(typed.code, /const CYCLIC_A=CYCLIC_B;/);
    assert.match(typed.code, /let bool_mixed=true==1;/);
    assert.match(typed.code, /let unsigned_left_fail=-1\+1u;/);
    assert.match(typed.code, /let unsigned_right_fail=1u\+-1;/);
    assert.match(typed.code, /if 1\{keep\(\);\}/);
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
      { renameLocals: false, removeUnused: false },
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

  test("propagates typed constants while folding conservative expressions", () => {
    const res = minify(
      `
      const DOUBLE = BASE * 2;
      const BASE = 4;
      const U: u32 = 1;
      const OK = U + 2u;
      const UNDER = U - 2u;

      fn f() -> bool {
        const local_flag = DOUBLE == 8;
        let folded = local_flag && true;
        let unsigned = OK + 1u;
        return folded;
      }
    `,
      { renameLocals: false, removeUnused: false },
    );

    assert.match(res.code, /const DOUBLE=8;/);
    assert.match(res.code, /const OK=3u;/);
    assert.match(res.code, /const UNDER=U-2u;/);
    assert.match(res.code, /const local_flag=true;/);
    assert.match(res.code, /let folded=true;/);
    assert.match(res.code, /let unsigned=4u;/);
  });

  test("folds typed integer constants with abstract integer operands", () => {
    const res = minify(
      `
      const I: i32 = 1;
      const U: u32 = 1;

      fn f() -> bool {
        let signed_add = I + 2;
        let signed_sub = I - 2;
        let unsigned_add = U + 2;
        let unsigned_underflow = U - 2;
        let unsigned_cmp = U <= 2;
        return unsigned_cmp;
      }
    `,
      { renameLocals: false, removeUnused: false },
    );

    assert.match(res.code, /let signed_add=3i;/);
    assert.match(res.code, /let signed_sub=-1i;/);
    assert.match(res.code, /let unsigned_add=3u;/);
    assert.match(res.code, /let unsigned_underflow=U-2;/);
    assert.match(res.code, /let unsigned_cmp=true;/);
  });

  test("keeps propagation scoped around shadows", () => {
    const res = minify(
      `
      const VALUE = 2;
      fn f(VALUE: i32) -> i32 {
        const from_param = VALUE + 1;
        {
          const VALUE = 4;
          let inner = VALUE + 1;
        }
        return VALUE + from_param;
      }
    `,
      { renameLocals: false, removeUnused: false },
    );

    assert.match(res.code, /const from_param=VALUE\+1;/);
    assert.match(res.code, /const VALUE=4;/);
    assert.match(res.code, /let inner=5;/);
    assert.match(res.code, /return VALUE\+from_param;/);
  });

  test("removes const_assert and unused items after constant propagation", () => {
    const res = minify(
      `
      const_assert false;
      const BASE = 4;
      const ALIAS = BASE + 1;
      fn helper() -> i32 { return ALIAS; }

      @compute @workgroup_size(1)
      fn main() {
        const_assert true;
        const local = ALIAS;
        let dead = local;
        var keep = 0;
      }
    `,
      { renameLocals: false, keepTopLevelUnused: false },
    );

    assert.equal(res.code, "@compute@workgroup_size(1)fn main(){var keep=0;}");
    assert.equal(res.plan.removedUnused, 7);
    assert.doesNotMatch(res.code, /const_assert|BASE|ALIAS|helper|local|dead/);
  });

  test("preserves external roots while pruning ordinary top-level declarations", () => {
    const res = minify(`
      const DEAD = 1;
      @group(0) @binding(0) var<uniform> external_value: i32;
      override WIDTH: i32 = 4;
      @compute @workgroup_size(1)
      fn main() {}
    `, {
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
      keepTopLevelUnused: false,
    });

    assert.equal(res.mode, "ast");
    assert.doesNotMatch(res.code, /DEAD/);
    assert.match(res.code, /@group\(0\)@binding\(0\)var<uniform> external_value:i32;/);
    assert.match(res.code, /override WIDTH:i32=4;/);
    assert.match(res.code, /@compute@workgroup_size\(1\)fn main\(\)\{\}/);
  });

  test("keepTopLevelUnused preserves unreferenced module declarations by default and when true", () => {
    const source = `
      const SHARED = 4;
      fn helper() -> i32 { return SHARED; }

      @compute @workgroup_size(1)
      fn main() {}
    `;

    const options = {
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    };

    const defaultResult = minify(source, options);
    assert.match(defaultResult.code, /const SHARED=4;/);
    assert.match(defaultResult.code, /fn helper\(\)->i32{return SHARED;}/);
    assert.match(defaultResult.code, /@compute@workgroup_size\(1\)fn main\(\)\{\}/);
    assert.equal(defaultResult.plan.removedUnused, 0);

    const preserved = minify(source, {
      ...options,
      keepTopLevelUnused: true,
    });
    assert.equal(preserved.code, defaultResult.code);
    assert.equal(preserved.plan.removedUnused, 0);

    const pruned = minify(source, {
      ...options,
      keepTopLevelUnused: false,
    });
    assert.equal(pruned.code, "@compute@workgroup_size(1)fn main(){}");
    assert.equal(pruned.plan.removedUnused, 2);
  });

  test("traverses manual statement attributes while renaming locals", () => {
    const module = parse("fn f(){var local: i32; _ = local;}");
    module.declarations[0].body.statements[0].attributes = [
      { kind: "Attribute", name: "diagnostic", args: [ident("off")] },
    ];

    const res = minify(module, { removeUnused: false });
    assert.deepEqual(res.plan.renames, [
      { scope: "block", functionName: "f", from: "local", to: "a" },
    ]);
    assert.equal(res.code, "fn f(){var a:i32;_=a;}");
  });

  test("keepTopLevelUnused still prunes unused function locals", () => {
    const source = `
      @compute @workgroup_size(1)
      fn main() {
        let root = 1;
        {
          let nested = 2;
        }
      }
    `;

    const defaultResult = minify(source, {
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    });
    assert.doesNotMatch(defaultResult.code, /let root=/);
    assert.doesNotMatch(defaultResult.code, /let nested=/);
    assert.equal(defaultResult.plan.removedUnused, 2);

    const preserved = minify(source, {
      keepTopLevelUnused: true,
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    });
    assert.doesNotMatch(preserved.code, /let root=/);
    assert.doesNotMatch(preserved.code, /let nested=/);
    assert.equal(preserved.plan.removedUnused, 2);
  });

  test("keeps local constants referenced from constructor and bitcast types when folding is disabled", () => {
    const res = minify(
      `
      @compute @workgroup_size(1)
      fn main() {
        var raw: u32;
        const N = 4;
        let constructed = array<i32, N>();
        let casted = bitcast<array<i32, N>>(raw);
        _ = constructed;
        _ = casted;
      }
    `,
      {
        renameLocals: false,
        foldConstants: false,
        normalizeLiterals: false,
        removeRedundantParens: false,
      },
    );

    assert.match(res.code, /const N=4;/);
    assert.match(res.code, /array<i32,N>\(\)/);
    assert.match(res.code, /bitcast<array<i32,N>>\(raw\)/);
    assert.equal(res.plan.removedUnused, 0);
  });

  test("folds local constants inside constructor and bitcast type expressions before DCE", () => {
    const res = minify(
      `
      @compute @workgroup_size(1)
      fn main() {
        var raw: u32;
        const N = 4;
        let constructed = array<i32, N>();
        let casted = bitcast<array<i32, N>>(raw);
        _ = constructed;
        _ = casted;
      }
    `,
      { renameLocals: false },
    );

    assert.doesNotMatch(res.code, /const N=/);
    assert.match(res.code, /array<i32,4>\(\)/);
    assert.match(res.code, /bitcast<array<i32,4>>\(raw\)/);
    assert.equal(res.plan.foldedConstants, 2);
    assert.equal(res.plan.removedUnused, 1);
  });

  test("preserves minified binary operator token boundaries", () => {
    const minus = minify(
      `const NEG = -1;
       fn f(foo: i32) -> i32 { return foo - (NEG); }`,
      { renameLocals: false, removeUnused: false },
    );
    assert.equal(minus.code, "const NEG=-1;fn f(foo:i32)->i32{return foo- -1;}");
    parse(minus.code);

    const ampersand = minify(
      "fn f(foo: i32, bar: i32) -> i32 { return foo & (&bar); }",
      { foldConstants: false, renameLocals: false, removeUnused: false },
    );
    assert.equal(ampersand.code, "fn f(foo:i32,bar:i32)->i32{return foo& &bar;}");
    parse(ampersand.code);
  });

  test("renames local constants used in type expressions before folding and DCE", () => {
    const source = `
      @compute @workgroup_size(1)
      fn main() {
        var raw: u32;
        const LongName = 4;
        let typed: array<i32, LongName> = array<i32, LongName>();
        var binding: binding_array<texture_2d<f32>, LongName>;
        let casted = bitcast<array<i32, LongName>>(raw);
        _ = typed;
        _ = casted;
      }
    `;

    const folded = minify(source);
    assert.doesNotMatch(folded.code, /LongName|const [a-zA-Z_][a-zA-Z0-9_]*=4/);
    assert.match(folded.code, /array<i32,4>/);
    assert.match(folded.code, /binding_array<texture_2d<f32>,4>/);
    assert.match(folded.code, /bitcast<array<i32,4>>/);
    assert.equal(folded.plan.foldedConstants, 4);
    assert.equal(folded.plan.removedUnused, 1);

    const notFolded = minify(source, { foldConstants: false });
    assert.doesNotMatch(notFolded.code, /LongName/);
    assert.match(notFolded.code, /const [a-zA-Z_][a-zA-Z0-9_]*=4;/);
    const renamedSize = notFolded.code.match(/const ([a-zA-Z_][a-zA-Z0-9_]*)=4;/)?.[1];
    assert.ok(renamedSize);
    assert.match(notFolded.code, new RegExp(`array<i32,${renamedSize}>`));
    assert.match(notFolded.code, new RegExp(`binding_array<texture_2d<f32>,${renamedSize}>`));
    assert.match(notFolded.code, new RegExp(`bitcast<array<i32,${renamedSize}>>`));
    assert.equal(notFolded.plan.removedUnused, 0);
  });


  test("preserves loop body bindings used by continuing blocks", () => {
    const source = `
      fn f() -> i32 {
        var i = 0;
        loop {
          let step = 1;
          continuing {
            i += step;
            break if i > 4;
          }
        }
        return i;
      }
    `;

    const res = minify(source, {
      foldConstants: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    });

    assert.equal(
      res.code,
      "fn f()->i32{var a=0;loop{let b=1;continuing{a+=b;break if a>4;}}return a;}",
    );
    assert.equal(res.plan.removedUnused, 0);
    assert.deepEqual(
      res.plan.renames.map((r) => r.from),
      ["i", "step"],
    );
    parse(res.code);
  });

  test("folds loop body constants referenced from continuing blocks", () => {
    const source = `
      fn f() -> i32 {
        var i = 0;
        loop {
          const step = 1;
          continuing {
            i += step;
            break if i > 4;
          }
        }
        return i;
      }
    `;

    const res = minify(source, {
      renameLocals: false,
      normalizeLiterals: false,
      removeRedundantParens: false,
    });

    assert.equal(
      res.code,
      "fn f()->i32{var i=0;loop{continuing{i+=1;break if i>4;}}return i;}",
    );
    assert.equal(res.plan.foldedConstants, 1);
    assert.equal(res.plan.removedUnused, 1);
    parse(res.code);
  });

  test("keeps member access token boundaries after paren removal and constant folding", () => {
    const parenRemoved = minify("fn f(){return (1).x;}", {
      renameLocals: false,
      foldConstants: false,
      normalizeLiterals: false,
      removeUnused: false,
    });
    assert.equal(parenRemoved.code, "fn f(){return 1 .x;}");
    parse(parenRemoved.code);

    const foldedConst = minify("fn f(){const C=0;return C.y;}", {
      renameLocals: false,
      normalizeLiterals: false,
      removeUnused: false,
    });
    assert.equal(foldedConst.code, "fn f(){const C=0;return 0 .y;}");
    parse(foldedConst.code);

    const foldedExpr = minify("fn f(){return (2|3).xy;}", {
      renameLocals: false,
      normalizeLiterals: false,
      removeUnused: false,
    });
    assert.equal(foldedExpr.code, "fn f(){return 3 .xy;}");
    parse(foldedExpr.code);
  });

});
