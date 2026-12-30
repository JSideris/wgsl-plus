#include "constants.wgsl"

fn linear_to_srgb_channel(channel: f32) -> f32 {
	let clamped = CLAMP01(channel);
	return pow(clamped, 1.0 / 2.2);
}

fn linear_to_srgb(color: vec3<f32>) -> vec3<f32> {
	return vec3<f32>(
		linear_to_srgb_channel(color.x),
		linear_to_srgb_channel(color.y),
		linear_to_srgb_channel(color.z),
	);
}

fn compute_luminance(color: vec3<f32>) -> f32 {
	return dot(color, vec3<f32>(0.2126, 0.7152, 0.0722));
}
