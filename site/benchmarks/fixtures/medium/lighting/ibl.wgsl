#include "../common/math.wgsl"
#include "../common/color.wgsl"
#include "types.wgsl"

fn evaluate_ibl_lighting(surface: SurfaceState, view_dir: vec3<f32>, ibl_strength: f32) -> vec3<f32> {
#ifdef ENABLE_IBL
	let sky_blend = CLAMP01(surface.normal.y * 0.5 + 0.5);
	let sky_color = mix(vec3<f32>(0.08, 0.10, 0.14), vec3<f32>(0.32, 0.48, 0.62), sky_blend);
	let ndotv = saturate_dot(surface.normal, view_dir);
	let grazing = pow5_scalar(1.0 - ndotv);
	let ambient = surface.albedo * sky_color * surface.ambient_occlusion;
	let reflection = sky_color * (0.15 + grazing * (1.0 - surface.roughness));
	let combined = (ambient + reflection * surface.metallic) * ibl_strength;
	return combined * (0.85 + 0.15 * compute_luminance(sky_color));
#else
	return vec3<f32>(0.0, 0.0, 0.0);
#endif
}
