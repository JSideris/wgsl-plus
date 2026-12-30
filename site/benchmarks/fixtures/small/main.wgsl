// Small WGSL+ benchmark fixture: single-file procedural tone & vignette shader
#define TILE_SIZE 16
#define MAX_SAMPLES 4
#define ENABLE_GAMMA_CORRECTION
#define QUALITY_LEVEL 2
#define SATURATE(v) clamp((v), 0.0, 1.0)
#define MIX_CHANNEL(a, b, t) ((a) * (1.0 - (t)) + (b) * (t))
#define LUMA_DOT(c) dot((c), vec3<f32>(0.2126, 0.7152, 0.0722))

#binding "frame_params"
#entrypoint "main"

struct FrameParams {
	resolution: vec2<f32>,
	elapsed: f32,
	exposure: f32,
	vignette_strength: f32,
	grain_amount: f32,
	tint_color: vec3<f32>,
	contrast: f32,
};

struct SampleState {
	base_color: vec3<f32>,
	weight: f32,
	luminance: f32,
};

@group(0) @binding(0) var<uniform> frame_params: FrameParams;

fn hash_scalar(coords: vec2<f32>) -> f32 {
	let projected = dot(coords, vec2<f32>(127.1, 311.7));
	return fract(sin(projected) * 43758.5453);
}

fn evaluate_tile_pattern(uv: vec2<f32>, elapsed: f32) -> vec3<f32> {
	let tile_scale = f32(TILE_SIZE);
	let cell = floor(uv * tile_scale);
	let local = fract(uv * tile_scale) - vec2<f32>(0.5, 0.5);
	let radial = length(local);
	let pulse = 0.5 + 0.5 * sin(elapsed + (cell.x + cell.y) * 0.35);
	let ring = smoothstep(0.45, 0.15, radial);
	let warm = vec3<f32>(0.92, 0.64, 0.18);
	let cool = vec3<f32>(0.18, 0.77, 0.71);
	return mix(cool, warm, SATURATE(pulse * ring));
}

fn accumulate_samples(uv: vec2<f32>, elapsed: f32) -> SampleState {
	var accum = vec3<f32>(0.0, 0.0, 0.0);
	var total_weight: f32 = 0.0;
	let inv_samples = 1.0 / f32(MAX_SAMPLES);

	for (var idx: i32 = 0; idx < MAX_SAMPLES; idx = idx + 1) {
		let offset = (f32(idx) - 1.5) * 0.0015;
		let shifted = uv + vec2<f32>(offset, -offset);
		let sample_color = evaluate_tile_pattern(shifted, elapsed);
		accum = accum + sample_color * inv_samples;
		total_weight = total_weight + inv_samples;
	}

	var state: SampleState;
	state.base_color = accum;
	state.weight = total_weight;
	state.luminance = LUMA_DOT(accum);
	return state;
}

fn apply_grade(color: vec3<f32>, exposure: f32, contrast: f32) -> vec3<f32> {
	let exposed = color * max(exposure, 0.05);
#if QUALITY_LEVEL >= 2
	let shoulder = exposed / (exposed + vec3<f32>(1.0, 1.0, 1.0));
	let midpoint = vec3<f32>(0.5, 0.5, 0.5);
	let graded = (shoulder - midpoint) * contrast + midpoint;
#else
	let graded = exposed * contrast;
#endif
	return vec3<f32>(
		SATURATE(graded.x),
		SATURATE(graded.y),
		SATURATE(graded.z),
	);
}

@fragment
fn main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> {
	let state = accumulate_samples(uv, frame_params.elapsed);
	let centered = uv - vec2<f32>(0.5, 0.5);
	let vignette = SATURATE(1.0 - dot(centered, centered) * frame_params.vignette_strength);
	let grain = (hash_scalar(uv * frame_params.resolution) - 0.5) * frame_params.grain_amount;

	let tinted = vec3<f32>(
		MIX_CHANNEL(state.base_color.x, frame_params.tint_color.x, 0.25),
		MIX_CHANNEL(state.base_color.y, frame_params.tint_color.y, 0.25),
		MIX_CHANNEL(state.base_color.z, frame_params.tint_color.z, 0.25),
	);

	var final_color = apply_grade(tinted * vignette + vec3<f32>(grain), frame_params.exposure, frame_params.contrast);
#ifdef ENABLE_GAMMA_CORRECTION
	final_color = pow(final_color, vec3<f32>(1.0 / 2.2));
#endif
	return vec4<f32>(final_color, state.weight);
}
