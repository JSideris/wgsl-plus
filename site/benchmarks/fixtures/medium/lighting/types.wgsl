// Lighting and surface structures with conditional fields
struct LightParams {
	direction: vec3<f32>,
	intensity: f32,
	radiance: vec3<f32>,
	shadow_bias: f32,
};

struct SurfaceState {
	position: vec3<f32>,
	normal: vec3<f32>,
	albedo: vec3<f32>,
	roughness: f32,
	metallic: f32,
#ifdef ENABLE_IBL
	ambient_occlusion: f32,
#endif
#ifndef DISABLE_CLEARCOAT
	clearcoat: f32,
#endif
};

struct SceneUniforms {
	camera_pos: vec3<f32>,
	exposure: f32,
	sun_dir: vec3<f32>,
	sun_intensity: f32,
	sun_color: vec3<f32>,
	ibl_strength: f32,
};
