import test, { describe } from "node:test";
import { assertAllSourcesRoundTrip } from "../../test-utils/helpers.mjs";

describe("Naga WGSL parser source fixtures", () => {
  const nagaParserSources = [
    [
      "simple vertex shader",
      `@vertex
fn main(@location(0) pos: vec3<f32>) -> @builtin(position) vec4<f32> {
    return vec4<f32>(pos, 1.0);
}`,
    ],
    [
      "struct declaration",
      `struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
}`,
    ],
    [
      "global variable",
      `@group(0) @binding(0) var<uniform> transform: mat4x4<f32>;`,
    ],
    ["const declaration", `const PI: f32 = 3.14159;`],
    [
      "complete vertex shader",
      `struct VertexOutput {
    @builtin(position) position: vec4<f32>,
    @location(0) uv: vec2<f32>,
}
@group(0) @binding(0) var<uniform> transform: mat4x4<f32>;
@vertex
fn vs_main(@location(0) pos: vec3<f32>, @location(1) uv: vec2<f32>) -> VertexOutput {
    var out: VertexOutput;
    out.position = transform * vec4<f32>(pos, 1.0);
    out.uv = uv;
    return out;
}`,
    ],
    [
      "expressions",
      `fn f() { let a = 1 + 2; let b = a * c; let c = a < b; let d = a && b; let e = a || b; let f = -y; let g = !y; let h = a.b; let i = a[0]; let j = foo(a, b); let k = vec3<f32>(1.0, 2.0, 3.0); let l = (a + b) * (c - d); }`,
    ],
    [
      "statements",
      `fn f() { return; return 42; var x: i32 = 1; let y = 1; x = 1; x += 1; if true { return; } else if false { return; } else { discard; } for (var i = 0; i < 10; i += 1) { continue; } while x < 10 { x += 1; } loop { break; } { let z = 1; } }`,
    ],
    ["type alias", `alias Float4 = vec4<f32>;`],
    [
      "fragment shader",
      `@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    return vec4<f32>(uv.x, uv.y, 0.0, 1.0);
}`,
    ],
    [
      "compute shader",
      `@compute @workgroup_size(64, 1, 1)
fn cs_main(@builtin(global_invocation_id) id: vec3<u32>) {
    let index = id.x;
}`,
    ],
    [
      "texture sampler",
      `@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
@fragment
fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
    return textureSample(t, s, uv);
}`,
    ],
    ["array type", `var<private> arr: array<f32, 10>;`],
    [
      "enable directive",
      `enable f16;
fn f() -> f16 { return 1.0h; }`,
    ],
    [
      "matrix types",
      `fn f() { var m2: mat2x2<f32>; var m3: mat3x3<f32>; var m4: mat4x4<f32>; var m23: mat2x3<f32>; var m34: mat3x4<f32>; }`,
    ],
    [
      "bitwise operators",
      `fn f() { let a = x & y; let b = x | y; let c = x ^ y; let d = x << 2u; let e = x >> 2u; let f = ~x; }`,
    ],
    ["pointer type", `fn f(p: ptr<function, f32>) { *p = 1.0; }`],
    [
      "switch statement",
      `@fragment
fn main(@location(0) idx: u32) -> @location(0) vec4<f32> {
    var color: vec4<f32>;
    switch idx { case 0u: { color = vec4<f32>(1.0, 0.0, 0.0, 1.0); } case 1u: { color = vec4<f32>(0.0, 1.0, 0.0, 1.0); } default: { color = vec4<f32>(0.0, 0.0, 1.0, 1.0); } }
    return color;
}`,
    ],
    [
      "override declarations",
      `@id(0) override width: f32 = 640.0; override height: u32; override scale = 2.0;`,
    ],
    ["bitcast", `fn f() { let x = bitcast<u32>(1.0); }`],
    ["increment decrement", `fn f() { var x: i32 = 0; x++; x--; }`],
    [
      "all assignment operators",
      `fn f() { var x: i32 = 0; x = 1; x += 1; x -= 1; x *= 1; x /= 1; x %= 1; x &= 1; x |= 1; x ^= 1; x <<= 1; x >>= 1; }`,
    ],
    ["expression statement", `fn f() { foo(1, 2); }`],
    [
      "atomic and binding array types",
      `var<workgroup> counter: atomic<u32>; @group(0) @binding(0) var textures: binding_array<texture_2d<f32>, 4>; @group(0) @binding(1) var textures2: binding_array<texture_2d<f32>>;`,
    ],
    ["pointer access mode", `fn f(p: ptr<storage, f32, read_write>) {}`],
    [
      "texture types",
      `@group(0) @binding(0) var t1: texture_1d<f32>; @group(0) @binding(1) var t2: texture_2d_array<f32>; @group(0) @binding(2) var t3: texture_depth_cube; @group(0) @binding(3) var t4: texture_storage_2d<rgba8unorm, write>;`,
    ],
    [
      "type constructor expressions",
      `fn f() { let a = vec2<f32>(1.0, 2.0); let b = vec4<f32>(1.0, 2.0, 3.0, 4.0); let c = mat2x2<f32>(1.0, 0.0, 0.0, 1.0); let d = bool(1); let e = i32(1.0); let f = u32(1); let g = f32(1); let h = f16(1.0); }`,
    ],
    [
      "unary ops",
      `fn f(p: ptr<function, i32>) { var x: i32; let a = &x; let b = *p; let c = ~0u; let d = -1.0; let e = !true; }`,
    ],
    [
      "const assert local and module",
      `const_assert(true); fn f() { const_assert(1 == 1); }`,
    ],
    ["diagnostic filter", `diagnostic(off, derivative_uniformity);`],
    [
      "f64 numeric suffixes",
      `var<private> v: f64 = 1lf; const k: f64 = 2.0lf; fn f(x: f64) -> f64 { let y: f64 = 3e1lf + 4.0e2lf; return x + y + k + 5.0lf; }`,
    ],
  ];

  test("ports Naga WGSL parser AST source cases", () => {
    assertAllSourcesRoundTrip(nagaParserSources);
  });
});
