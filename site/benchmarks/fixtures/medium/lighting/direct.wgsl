#include "brdf.wgsl"
#include "shadows.wgsl"

fn evaluate_direct_lighting(surface: SurfaceState, light: LightParams, view_dir: vec3<f32>) -> vec3<f32> {
	let light_dir = safe_normalize(light.direction);
	let half_vec = safe_normalize(view_dir + light_dir);
	let ndotl = saturate_dot(surface.normal, light_dir);
	let ndotv = max(saturate_dot(surface.normal, view_dir), EPSILON);
	let ndoth = saturate_dot(surface.normal, half_vec);
	let vdoth = saturate_dot(view_dir, half_vec);

	let f0 = mix(vec3<f32>(0.04), surface.albedo, surface.metallic);
	let fresnel = fresnel_schlick(vdoth, f0);
	let ndf = distribution_ggx(ndoth, surface.roughness);
	let geom = geometry_schlick(ndotv, surface.roughness) * geometry_schlick(ndotl, surface.roughness);

	let spec = (ndf * geom * fresnel) / max(4.0 * ndotv * ndotl, EPSILON);
	let diffuse = (vec3<f32>(1.0) - fresnel) * (1.0 - surface.metallic) * surface.albedo * INV_PI;
	let shadow = evaluate_shadow_visibility(surface, light);

#if LIGHTING_QUALITY >= 2
	return (diffuse + spec) * light.radiance * light.intensity * ndotl * shadow;
#else
	return diffuse * light.radiance * light.intensity * ndotl * shadow;
#endif
}
