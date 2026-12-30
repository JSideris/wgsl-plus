// b.wgsl includes a.wgsl back, forming a cycle
fn b_helper() {}
#include "a.wgsl"
