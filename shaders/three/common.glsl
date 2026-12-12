// The data both scene shaders read. src/lib/three/gpu-renderer.ts fills it
// in; the numbers here must match the ones there.

// The frame, as vec4s: the camera, fog, lights and textures.
//   0-3  the view matrix (camera.matrixWorldInverse), by column
//   4    the camera's position
//   5    ambient light
//   6    fog color, and in w the kind of fog: 0 none, 1 linear, 2 exponential
//   7    fog near, far and density
//   8    light counts (as uint bits): hemisphere, directional, point, spot
//   9    frame width and height, then (as uint bits) where lights and
//        textures start
// Lights, one after another: hemisphere (sky, ground, up), directional
// (direction, color), point (position and distance, color and decay), spot
// (position and distance, direction and cone cosine, color and decay,
// penumbra cosine). Textures: info (as uint bits: first word, width,
// height, flags), then the UV transform's rows for u and for v.
layout(std430, set = 0, binding = 0) readonly buffer Frame {
  vec4 frame[];
};

const int FRAME_VIEW = 0;
const int FRAME_CAMERA = 4;
const int FRAME_AMBIENT = 5;
const int FRAME_FOG_COLOR = 6;
const int FRAME_FOG = 7;
const int FRAME_COUNTS = 8;
const int FRAME_SIZE = 9;
// x and y: how far the whole frame is shifted, in pixels, for temporal
// upscalers like FSR 3. Motion leaves the shift out.
const int FRAME_JITTER = 10;

// One draw call: an object (or one instance of it) with one material
struct Draw {
  mat4 clip;          // projection × view × world
  mat4 previous_clip; // the same in the previous frame, for motion
  mat4 world;
  mat4 normal;        // the normal matrix, in the top-left 3×3
  vec4 color;         // linear rgb and opacity
  vec4 emissive;      // linear rgb, and the alpha test in w
  vec4 specular;      // linear rgb, and the shininess in w
  vec4 extra;         // roughness, metalness, point size in pixels
  uvec4 geometry;     // first vertex, first index (or NO_INDEX), kind, first element
  uvec4 material;     // shading, flags, map texture, matcap texture (or NO_TEXTURE)
};

layout(std430, set = 0, binding = 1) readonly buffer Draws {
  Draw draws[];
};

// VERTEX_FLOATS per vertex: position (3), normal (3), uv (2), color (4)
layout(std430, set = 0, binding = 2) readonly buffer Vertices {
  float vertices[];
};
const uint VERTEX_FLOATS = 12;

// Vertex indices, and texture pixels (RGBA, red in the low byte)
layout(std430, set = 0, binding = 3) readonly buffer Words {
  uint words[];
};

layout(push_constant) uniform Constants {
  uint draw;
} constants;

const uint NO_INDEX = 0xffffffffu;
const uint NO_TEXTURE = 0xffffffffu;

const uint KIND_TRIANGLES = 0u;
const uint KIND_LINES = 1u;
const uint KIND_POINTS = 2u;

const uint SHADING_BASIC = 0u;
const uint SHADING_LAMBERT = 1u;
const uint SHADING_PHONG = 2u;
const uint SHADING_STANDARD = 3u;
const uint SHADING_TOON = 4u;
const uint SHADING_NORMAL = 5u;
const uint SHADING_MATCAP = 6u;

const uint FLAG_VERTEX_COLORS = 1u;
const uint FLAG_FLAT = 2u;
const uint FLAG_HAS_NORMALS = 4u;
const uint FLAG_FOG = 8u;
const uint FLAG_BLEND = 16u;
const uint FLAG_MIRRORED = 32u;
const uint FLAG_POINT_ATTENUATION = 64u;
// the material's side is in bits 8 and 9
const uint SIDE_SHIFT = 8u;

const uint FRONT_SIDE = 0u;
const uint BACK_SIDE = 1u;
const uint DOUBLE_SIDE = 2u;

const uint TEXTURE_SRGB = 1u;
const uint TEXTURE_FLIP_Y = 2u;
const uint TEXTURE_NEAREST = 4u;
// wrapping, 0 clamp, 1 repeat, 2 mirrored repeat: u in bits 4-5, v in 6-7
const uint TEXTURE_WRAP_U_SHIFT = 4u;
const uint TEXTURE_WRAP_V_SHIFT = 6u;

vec2 frame_size() {
  return frame[FRAME_SIZE].xy;
}

vec2 frame_jitter() {
  return frame[FRAME_JITTER].xy;
}
