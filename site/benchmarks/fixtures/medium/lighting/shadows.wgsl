#include "../common/math.wgsl"
#include "types.wgsl"

fn evaluate_shadow_visibility(surface: SurfaceState, light: LightParams) -> f32 {
	let ndotl = saturate_dot(surface.normal, light.direction);
#ifdef ENABLE_SHADOW_PCF
	var visibility: f32 = 0.0;
	for (var tap: i32 = -1; tap <= 1; tap = tap + 1) {
		let offset = f32(tap) * light.shadow_bias;
		visibility = visibility + CLAMP01(ndotl - offset);
	}
	return visibility / 3.0;
#else
	return CLAMP01(ndotl - light.shadow_bias);
#endif
}
