    #include "../shared/leaf.wgsl"

fn mid(x: f32) -> f32 {
  return leaf(x) * 2.0;
}
