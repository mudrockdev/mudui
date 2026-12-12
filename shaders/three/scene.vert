#version 450
// Moves a vertex of a three.js object onto the screen. There are no vertex
// attributes: the vertex is read from the storage buffers by its number.
#extension GL_GOOGLE_include_directive : require
#include "common.glsl"

layout(location = 0) out vec3 v_position; // world position
layout(location = 1) out vec3 v_normal;   // world normal
layout(location = 2) out vec2 v_uv;
layout(location = 3) out vec4 v_color;    // vertex color, linear
layout(location = 4) out vec3 v_previous; // clip x, y and w in the previous frame

// A point is a square of two triangles around it, in pixels times its size
const vec2 CORNERS[6] = vec2[](
  vec2(-0.5, -0.5), vec2(0.5, -0.5), vec2(0.5, 0.5),
  vec2(-0.5, -0.5), vec2(0.5, 0.5), vec2(-0.5, 0.5)
);

void main() {
  Draw draw = draws[constants.draw];
  uint kind = draw.geometry.z;
  uint flags = draw.material.y;
  uint element = draw.geometry.w + (kind == KIND_POINTS
    ? uint(gl_VertexIndex) / 6u
    : uint(gl_VertexIndex));
  uint vertex = draw.geometry.y == NO_INDEX
    ? element
    : words[draw.geometry.y + element];
  uint base = (draw.geometry.x + vertex) * VERTEX_FLOATS;

  vec4 position = vec4(vertices[base], vertices[base + 1], vertices[base + 2], 1);
  vec3 normal = vec3(vertices[base + 3], vertices[base + 4], vertices[base + 5]);
  v_uv = vec2(vertices[base + 6], vertices[base + 7]);
  v_color = (flags & FLAG_VERTEX_COLORS) != 0u
    ? vec4(vertices[base + 8], vertices[base + 9], vertices[base + 10], vertices[base + 11])
    : vec4(1);
  v_position = (draw.world * position).xyz;
  v_normal = mat3(draw.normal) * normal;
  vec4 previous = draw.previous_clip * position;
  v_previous = vec3(previous.xy, previous.w);

  vec4 clip = draw.clip * position;
  if (kind == KIND_POINTS) {
    vec2 size = frame_size();
    float pixels = (flags & FLAG_POINT_ATTENUATION) != 0u
      ? draw.extra.z * size.y * 0.5 / clip.w
      : draw.extra.z;
    pixels = max(pixels, 1.0);
    clip.xy += CORNERS[gl_VertexIndex % 6] * pixels * 2.0 / size * clip.w;
  }
  // three.js's clip space has y up and depth from -w to w; Vulkan's has y
  // down and depth from 0 to w
  gl_Position = vec4(clip.x, -clip.y, (clip.z + clip.w) * 0.5, clip.w);
  // shift by the jitter, in pixels with y down like Vulkan's
  gl_Position.xy += frame_jitter() * 2.0 / frame_size() * clip.w;
}
