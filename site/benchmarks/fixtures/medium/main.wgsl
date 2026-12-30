// Medium WGSL+ benchmark fixture entrypoint (12-file shallow include graph)
#include "config.wgsl"
#include "lighting/direct.wgsl"
#include "lighting/ibl.wgsl"
#include "materials/pbr.wgsl"
#include "post/tonemap.wgsl"

#binding "scene_uniforms"
#entrypoint "main"

@group(0) @binding(0) var<uniform> scene_uniforms: SceneUniforms;

@fragment
fn main(
	@location(0) world_pos: vec3<f32>,
	@location(1) world_normal: vec3<f32>,
) -> @location(0) vec4<f32> {
	let surface = build_pbr_surface(world_pos, world_normal);
	let view_dir = safe_normalize(scene_uniforms.camera_pos - surface.position);

	var sun_light: LightParams;
	sun_light.direction = scene_uniforms.sun_dir;
	sun_light.intensity = scene_uniforms.sun_intensity;
	sun_light.radiance = scene_uniforms.sun_color;
	sun_light.shadow_bias = 0.015;

	let direct = evaluate_direct_lighting(surface, sun_light, view_dir);
	let ibl = evaluate_ibl_lighting(surface, view_dir, scene_uniforms.ibl_strength);
	let ldr = apply_tonemap(direct + ibl, scene_uniforms.exposure);
	return vec4<f32>(ldr, 1.0);
}
