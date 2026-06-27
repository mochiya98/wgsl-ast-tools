export const defaultSource = `enable f16;
diagnostic(off, derivative_uniformity);

const TILE: u32 = 4u;
const_assert TILE == 4u;

alias Color = vec4<f32>;
@id(0) override temporal: bool = true;

struct Params {
  size: vec2<u32>,
  inv: vec2<f32>,
  blend: f32,
}

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var<storage, read_write> output: array<Color>;
var<private> phase: u32 = 0u;

@compute @workgroup_size(TILE, TILE, 1)
fn weave(@builtin(global_invocation_id) gid: vec3<u32>) {
  if gid.x >= params.size.x || gid.y >= params.size.y { return; }

  let index = gid.y * params.size.x + gid.x;
  let uv = (vec2<f32>(gid.xy) + 0.5) * params.inv;
  let bits = (index ^ 0x9e3779b9u) * 2246822519u;
  let jitter = vec2<f32>(f32(bits & 15u), f32(bits >> 4u & 15u)) / 15.0 - 0.5;
  let base = textureSampleLevel(scene, linearSampler, uv + jitter * params.inv, 0.0);

  var dir = vec2<f32>(1.0, 0.0);
  switch bits & 3u {
    case 1u: { dir = vec2<f32>(0.0, 1.0); }
    case 2u: { dir = vec2<f32>(-1.0, 0.0); }
    default: {}
  }

  var color = base;
  var weight = 1.0;

  for (var step = 1u; step <= 2u; step++) {
    let tap = textureSampleLevel(scene, linearSampler, uv + dir * f32(step) * params.inv, 0.0);
    let gain = clamp(1.0 - length(base.xyz - tap.xyz), 0.0, 1.0) / f32(step);
    color += tap * gain;
    weight += gain;
    if gain < 1.0e-3 { break; }
  }

  loop {
    color = mix(color / weight, base, select(0.125, params.blend, temporal));
    continuing { phase++; break if phase % 2u == 0u; }
  }

  output[index] = clamp(color, vec4<f32>(0.0), vec4<f32>(1.0));
}

@fragment
fn debug(@location(0) uv: vec2<f32>) -> @location(0) Color {
  if uv.x < 0.0 || uv.y < 0.0 { discard; }
  return vec4<f32>(uv, f32(phase) / 2.0, 1.0);
}`;
