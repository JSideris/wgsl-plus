#include "../common/math.wgsl"
#include "types.wgsl"

fn distribution_ggx(ndoth: f32, roughness: f32) -> f32 {
	let alpha = SQUARE(roughness);
	let alpha_sq = SQUARE(alpha);
	let denom = SQUARE(ndoth) * (alpha_sq - 1.0) + 1.0;
	return alpha_sq / max(PI * SQUARE(denom), EPSILON);
}

fn geometry_schlick(ndotv: f32, roughness: f32) -> f32 {
	let k = SQUARE(roughness + 1.0) * 0.125;
	return ndotv / max(ndotv * (1.0 - k) + k, EPSILON);
}

fn fresnel_schlick(cos_theta: f32, base_reflectivity: vec3<f32>) -> vec3<f32> {
	let factor = pow5_scalar(CLAMP01(1.0 - cos_theta));
	return base_reflectivity + (vec3<f32>(1.0) - base_reflectivity) * factor;
}
