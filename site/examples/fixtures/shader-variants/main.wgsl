#define VARIANT_NORMAL_MAPPING
#define VARIANT_SKINNING

struct VertexInput {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,

  #ifdef VARIANT_NORMAL_MAPPING
    @location(2) tangent: vec4<f32>,
    @location(3) texcoord: vec2<f32>,
  #else
    @location(2) texcoord: vec2<f32>,
  #endif

  #ifdef VARIANT_SKINNING
    @location(4) joints: vec4<u32>,
    @location(5) weights: vec4<f32>,
  #endif
};

#entrypoint "vs_main"
@vertex
fn vs_main(in: VertexInput) -> @builtin(position) vec4<f32> {
  return vec4<f32>(in.position, 1.0);
}
