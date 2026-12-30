#include "../common/color.wgsl"

fn apply_tonemap(hdr_color: vec3<f32>, exposure: f32) -> vec3<f32> {
	let scaled = hdr_color * max(exposure, 0.05);
#if TONEMAP_MODE == 1
	let a = 2.51;
	let b = 0.03;
	let c = 2.43;
	let d = 0.59;
	let e = 0.14;
	let mapped = (scaled * (a * scaled + vec3<f32>(b))) / (scaled * (c * scaled + vec3<f32>(d)) + vec3<f32>(e));
#elif TONEMAP_MODE == 2
	let mapped = scaled / (scaled + vec3<f32>(1.0));
#else
	let mapped = scaled;
#endif
	return linear_to_srgb(mapped);
}
