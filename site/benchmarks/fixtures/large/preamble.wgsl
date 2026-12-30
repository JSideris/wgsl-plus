// Shared base WGSL+ preamble for the deterministic large benchmark graph
#define BASE_SCALE 0.125
#define CLAMP01(x) clamp((x), 0.0, 1.0)
#define MIX_WEIGHT(a, b, t) ((a) * (1.0 - (t)) + (b) * (t))
#define SHADER_TIER 2

struct LargeUniforms {
	time: f32,
	gain: f32,
	bias: f32,
	gamma: f32,
	accent: vec3<f32>,
	pad0: f32,
};

fn base_bias(v: f32) -> f32 {
	return CLAMP01(v * BASE_SCALE + 0.0625);
}
