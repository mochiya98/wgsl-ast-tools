import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { encode, minify, parse, reparses } from "../../test-utils/helpers.mjs";

describe("WGSL parser, encoder and minifier features", () => {
  test("parses and encodes simple compute shader", () => {
    const source = `@compute @workgroup_size(1) fn main() { var x: i32 = 1 + 2; return; }`;
    const ast = parse(source);
    assert.equal(ast.functions[0].name, "main");
    assert.match(encode(ast), /fn main/);
    assert.equal(
      reparses(source),
      "@compute@workgroup_size(1)fn main(){var a:i32=3;return;}",
    );
  });

  test("supports no-argument attribute separators in minified output", () => {
    const out = reparses(
      `@vertex fn vs() -> @builtin(position) @invariant vec4f { return vec4f(1.0); }`,
    );
    assert.match(out, /@vertex fn vs/);
    assert.match(out, /@invariant vec4f/);
  });

  test("minifies newline-separated fragment entry point without merging tokens", () => {
    const out = reparses(
      `@fragment
fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }`,
    );
    assert.equal(out, "@fragment fn fs_main()->@location(0)vec4f{return vec4f(1.0);}");
  });

  test("supports structs, attributes and globals", () => {
    const source = `
    enable f16;
    struct VertexOut { @builtin(position) pos: vec4<f32>, @location(0) uv: vec2<f32>, }
    @group(0) @binding(0) var<uniform> camera: VertexOut;
  `;
    const out = reparses(source);
    assert.match(out, /struct VertexOut/);
    assert.match(out, /var<uniform> camera:VertexOut;/);
  });

  test("supports aliases, overrides, const_assert", () => {
    const source = `
    alias V = vec4<f32>;
    @id(1) override scale: f32 = 2.0;
    const c: bool = true;
    const_assert(c);
  `;
    const ast = parse(source);
    assert.equal(ast.aliases.length, 1);
    assert.equal(ast.overrides.length, 1);
    assert.equal(
      reparses(source),
      "alias V=vec4<f32>;@id(1)override scale:f32=2.0;const c:bool=true;",
    );
  });

  test("supports pointer, array and binding array types", () => {
    const source = `
    alias P = ptr<function, array<vec4<f32>, 4>, read>;
    @group(0) @binding(1) var texs: binding_array<texture_2d<f32>, 8>;
  `;
    const out = reparses(source);
    assert.match(out, /ptr<function,array<vec4<f32>,4>,read>/);
    assert.match(out, /binding_array<texture_2d<f32>,8>/);
  });

  test("keeps minified Module derived arrays indexed to declarations", () => {
    const res = minify("fn f(long_name:i32){let local=long_name;}", { removeUnused: false });
    assert.equal(res.code, "fn f(a:i32){let b=a;}");
    assert.equal(res.ast.declarations[0], res.ast.functions[0]);
    assert.equal(res.ast.functions[0].params[0].name, "a");
  });

  test("parses minified nested template close before assignment", () => {
    const src = "fn f(){var x: array<vec2<i32>> = array<vec2<i32>,1>();}";
    const out = minify(src).code;
    assert.equal(out, "fn f(){var a:array<vec2<i32>>=array<vec2<i32>,1>();}");
    parse(out);
  });

  test("preserves float-sensitive right-nested add and multiply grouping", () => {
    const out = minify("fn f(a:f32,b:f32,c:f32)->f32{return a+(b+c);}", {
      renameLocals: false,
      foldConstants: false,
    }).code;
    assert.match(out, /a\+\(b\+c\)/);
  });

  test("honors encode preserveParens while omitting redundant parens by default", () => {
    const ast = parse("fn f(){let x=(a+b);let y=a+(b+c);}");
    assert.equal(
      encode(ast, { minify: true, preserveParens: true }).trim(),
      "fn f(){let x=(a+b);let y=a+(b+c);}",
    );
    assert.equal(
      encode(ast, { minify: true, preserveParens: false }).trim(),
      "fn f(){let x=a+b;let y=a+(b+c);}",
    );
  });

  test("rejects WGSL keywords as binding identifiers", () => {
    assert.throws(() => parse("fn f(fn:i32){}"), /expected parameter name/);
    assert.throws(
      () => parse("fn f(){let return=1;}"),
      /expected let binding name/,
    );
  });

  test("renames parameters and block locals", () => {
    const source = `fn add(left: i32, right: i32) -> i32 { let sum = left + right; return sum; }`;
    const res = minify(source);
    assert.equal(res.code, "fn add(a:i32,b:i32)->i32{let c=a+b;return c;}");
    assert.deepEqual(
      res.plan.renames.map((r) => r.from),
      ["left", "right", "sum"],
    );
  });

  test("renames shadowed locals with lexical scope correctness", () => {
    const source = `fn f(a: i32) -> i32 { var x = a; { let x = 4; x = x + 1; } return x; }`;
    const res = minify(source);
    parse(res.code);
    assert.equal(
      res.code,
      "fn f(a:i32)->i32{var b=a;{let c=4;c=c+1;}return b;}",
    );
  });

  test("reuses short local names only in disjoint lexical scopes", () => {
    const source = `fn f(){ { let alpha=1; let beta=alpha; } { let gamma=2; let delta=gamma; } } fn g(long_name:i32)->i32 { let another=long_name; return another; }`;
    const res = minify(source, { removeUnused: false });
    parse(res.code);
    assert.equal(
      res.code,
      "fn f(){{let a=1;let b=a;}{let a=2;let b=a;}}fn g(a:i32)->i32{let b=a;return b;}",
    );
  });

  test("does not rename locals to bare call target names", () => {
    const res = minify(`fn f(long_name: i32) -> i32 { return a(long_name); }`);
    parse(res.code);
    assert.equal(res.code, "fn f(b:i32)->i32{return a(b);}");
  });

  test("normalizes numeric literal spellings without changing suffixes", () => {
    const source = `fn f() { let a = 0x0000000Fu; let b = 0b1010; let c = 0001.5000e+003f; let d = 000.5000h; }`;
    const res = minify(source, { renameLocals: false, removeUnused: false });
    parse(res.code);
    assert.equal(
      res.code,
      "fn f(){let a=15u;let b=10;let c=1.5e3f;let d=.5h;}",
    );
    assert.equal(res.plan.normalizedLiterals, 4);
  });

  test("folds conservative integer and boolean constants", () => {
    const source = `
    const A: i32 = 1 + 2 * 3;
    fn f() {
      let a = (10 - 3) % 4;
      let b = !false && (2u + 3u == 5u);
      let c = 1 / 0;
    }
  `;
    const res = minify(source, { renameLocals: false, removeUnused: false });
    parse(res.code);
    assert.equal(
      res.code,
      "const A:i32=7;fn f(){let a=3;let b=true;let c=1/0;}",
    );
    assert.equal(res.plan.foldedConstants, 8);
  });

  test("can disable constant folding", () => {
    const source = `fn f() { let value = 1 + 2; }`;
    const res = minify(source, { renameLocals: false, foldConstants: false, removeUnused: false });
    parse(res.code);
    assert.equal(res.code, "fn f(){let value=1+2;}");
    assert.equal(res.plan.foldedConstants, 0);
  });

  test("preserves member names and swizzles", () => {
    const source = `struct S { value: vec4<f32>, } fn f(s: S) -> f32 { let v = s.value.x; return v; }`;
    const out = reparses(source);
    assert.match(out, /\.value\.x/);
  });

  test("handles if else while loop and break if", () => {
    const source = `
    fn f(n: i32) -> i32 {
      var acc: i32 = 0;
      var i: i32 = 0;
      loop {
        if i > n { break; } else if i == n { continue; } else { acc += i; }
        continuing { i++; break if i == 10; }
      }
      return acc;
    }
  `;
    const out = reparses(source);
    assert.match(out, /else if/);
    assert.match(out, /loop\{/);
    assert.match(out, /continuing\{/);
    assert.match(out, /break if/);
  });

  test("supports for-header let/const declarations and member callees", () => {
    const module = parse(`
      fn f(obj: Obj) {
        for (let i = 0; i < 2; i = i + 1) {}
        for (const limit = 2; limit > 0;) {}
        obj.method(1);
      }
    `);

    const compact = encode(module, { minify: true }).trim();
    assert.match(compact, /for\(let i=0;i<2;i=i\+1\)\{\}/);
    assert.match(compact, /for\(const limit=2;limit>0;\)\{\}/);
    assert.match(compact, /obj\.method\(1\);/);

    const pretty = encode(module);
    assert.match(pretty, /for\(let i=0;i < 2;i=i\+1\) \{\}/);
  });

  test("handles for loops", () => {
    const source = `fn f() { var sum = 0; for (var i = 0; i < 4; i++) { sum += i; } }`;
    const out = reparses(source);
    assert.match(out, /for\(var b=0;b<4;b\+\+\)/);
  });

  test("handles switch cases including WGSL/Naga trailing-comma forms", () => {
    const source = `fn f(x: i32) -> i32 { switch x { case 0, 1, { return 1; } case 2, default: { return 2; } default { return 3; } } }`;
    const out = reparses(source);
    assert.match(out, /switch a\{/);
    assert.match(out, /case 0,1:/);
    assert.match(out, /case 2,default:/);
    assert.match(out, /default:/);
  });

  test("removes redundant parentheses with precedence preservation", () => {
    const source = `fn f(a: i32, b: i32, c: i32) -> i32 { return (a + b) * (c - 1); }`;
    const res = minify(source);
    assert.equal(res.code, "fn f(a:i32,b:i32,c:i32)->i32{return (a+b)*(c-1);}");
    assert.equal(res.plan.removedRedundantParens, 2);
  });

  test("avoids merging unary minus into decrement tokens", () => {
    const source = `fn f(i: i32) -> i32 { let a = - -i; let b = - - -i; return a + b; }`;
    const out = reparses(source);
    assert.match(out, /- -a/);
  });

  test("supports bitcast, constructors and custom-type constructor calls", () => {
    const source = `struct S { x: f32, } fn f(x: u32) -> f32 { return bitcast<f32>(x) + vec2<f32>(1.0, 2.0).x + S(1.0).x; }`;
    const out = reparses(source);
    assert.match(out, /bitcast<f32>\(a\)/);
    assert.match(out, /vec2<f32>\(1.0,2.0\)\.x/);
    assert.match(out, /S\(1.0\)\.x/);
  });

  test("can disable local renaming", () => {
    const source = `fn f(long_name: i32) -> i32 { let other = long_name; return other; }`;
    const out = minify(source, { renameLocals: false }).code;
    assert.equal(
      out,
      "fn f(long_name:i32)->i32{let other=long_name;return other;}",
    );
  });

  test("supports diagnostic directive", () => {
    const out = reparses(`diagnostic(off, derivative_uniformity); fn f() {}`);
    assert.equal(out, "diagnostic(off,derivative_uniformity);fn f(){}");
  });
});
