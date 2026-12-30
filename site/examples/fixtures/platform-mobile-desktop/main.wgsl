#ifdef MOBILE
  #define MAX_LIGHTS 4
  #define WORKGROUP_SIZE 64
#else
  #define MAX_LIGHTS 16
  #define WORKGROUP_SIZE 128
#endif

@compute @workgroup_size(WORKGROUP_SIZE)
fn compute_lighting() {
  let max_lights: u32 = MAX_LIGHTS;
  for (var i: u32 = 0u; i < max_lights; i = i + 1u) {
    // Accumulate light contribution
  }
}
