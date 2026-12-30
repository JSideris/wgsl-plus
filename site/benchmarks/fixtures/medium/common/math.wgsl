#include "constants.wgsl"

fn safe_normalize(direction: vec3<f32>) -> vec3<f32> {
	let len_sq = dot(direction, direction);
	return direction * inverseSqrt(max(len_sq, EPSILON));
}

fn saturate_dot(lhs: vec3<f32>, rhs: vec3<f32>) -> f32 {
	return CLAMP01(dot(lhs, rhs));
}

fn pow5_scalar(value: f32) -> f32 {
	let sq = SQUARE(value);
	return sq * sq * value;
}
