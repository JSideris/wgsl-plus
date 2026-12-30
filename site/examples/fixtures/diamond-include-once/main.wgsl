#include "a.wgsl"
#include "b.wgsl"

@fragment
fn main() -> @location(0) vec4<f32> {
  let intensity = a() + b();
  return vec4<f32>(intensity, intensity, intensity, 1.0);
}
