#binding "scene_uniforms"
#entrypoint "main"

// Uniform buffer bound from the host pipeline; obfuscate emits a //#!binding map.
struct SceneUniforms {
	view_proj: mat4x4<f32>,
	tint_color: vec4<f32>,
};

@group(0) @binding(0) var<uniform> scene_uniforms: SceneUniforms;

// Helper function renamed during obfuscation while preserving .rgb and .a swizzles.
fn shade_surface(base_color: vec4<f32>, tint: vec4<f32>) -> vec4<f32> {
	let blended_rgb = base_color.rgb * tint.rgb;
	let combined_alpha = base_color.a * tint.a;
	return vec4<f32>(blended_rgb, combined_alpha);
}

// Fragment entry point preserved via #entrypoint "main".
@fragment
fn main(@location(0) base_color: vec4<f32>) -> @location(0) vec4<f32> {
	return shade_surface(base_color, scene_uniforms.tint_color);
}
