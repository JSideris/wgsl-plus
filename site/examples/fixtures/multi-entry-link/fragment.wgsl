#include "shared.wgsl"

@fragment
fn fs_main() -> @location(0) vec4<f32> {
  return vec4<f32>(0.2, 0.7, 1.0, 1.0);
}
