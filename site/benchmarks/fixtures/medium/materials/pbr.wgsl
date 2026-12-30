#include "../common/color.wgsl"
#include "../lighting/types.wgsl"

fn build_pbr_surface(world_pos: vec3<f32>, world_normal: vec3<f32>) -> SurfaceState {
	var surface: SurfaceState;
	surface.position = world_pos;
	surface.normal = normalize(world_normal);
	let checker = fract(world_pos.x * 0.5) * fract(world_pos.z * 0.5);
	surface.albedo = mix(vec3<f32>(0.18, 0.68, 0.64), vec3<f32>(0.88, 0.60, 0.16), checker);
	surface.roughness = clamp(0.25 + checker * 0.45, 0.08, 0.95);
	surface.metallic = clamp(0.2 + compute_luminance(surface.albedo) * 0.5, 0.0, 1.0);
#ifdef ENABLE_IBL
	surface.ambient_occlusion = 0.92;
#endif
#ifndef DISABLE_CLEARCOAT
	surface.clearcoat = 0.35;
#endif
	return surface;
}
