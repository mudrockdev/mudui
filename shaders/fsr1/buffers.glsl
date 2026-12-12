// The buffers and constants that both FSR 1 passes share. The CPU side that
// fills them is src/lib/three/fsr-gpu.ts.

// The frame to upscale: one RGBA pixel per uint, red in the low byte
layout(std430, set = 0, binding = 0) readonly buffer InputPixels {
  uint input_pixels[];
};

// EASU's output and RCAS's input, kept as floats between the passes
layout(std430, set = 0, binding = 1) buffer UpscaledPixels {
  vec4 upscaled_pixels[];
};

// The final frame, packed like the input
layout(std430, set = 0, binding = 2) writeonly buffer OutputPixels {
  uint output_pixels[];
};

layout(push_constant) uniform Constants {
  // from FsrEasuCon()
  uvec4 easu_con0;
  uvec4 easu_con1;
  uvec4 easu_con2;
  uvec4 easu_con3;
  // from FsrRcasCon()
  uvec4 rcas_con;
  uvec2 input_size;
  uvec2 output_size;
} constants;
