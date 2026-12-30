#include "shared.wgsl"

@group(0) @binding(0)
var<uniform> frame: FrameData;

@vertex
fn vs_main(@location(0) pos: vec3<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(pos.x + sin(frame.time) * 0.1, pos.y, pos.z, 1.0);
}
