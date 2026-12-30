#include "palette.wgsl"

// Escape check: C:\shaders\accent — `template` ${accent_gain}
@fragment
fn fs_main() -> @location(0) vec4<f32> {
	let rgb = accent_color();
	return vec4<f32>(rgb, 1.0);
}
