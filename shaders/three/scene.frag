#version 450
// Shades a three.js surface, the same way SoftwareRenderer does (see
// src/lib/three/renderer.ts), and writes its color, depth and motion.
#extension GL_GOOGLE_include_directive : require
#include "common.glsl"

layout(location = 0) in vec3 v_position;
layout(location = 1) in vec3 v_normal;
layout(location = 2) in vec2 v_uv;
layout(location = 3) in vec4 v_color;
layout(location = 4) in vec3 v_previous;

layout(location = 0) out vec4 out_color;  // sRGB, and alpha
layout(location = 1) out float out_depth; // -1 (near) to 1 (far)
layout(location = 2) out vec2 out_motion; // pixels moved since the last frame

const float RECIPROCAL_PI = 0.3183098861837907;

float saturate(float value) {
  return clamp(value, 0.0, 1.0);
}

// Like GLSL's smoothstep, but defined when low >= high too
float smooth_step(float low, float high, float value) {
  float t = saturate((value - low) / (high - low));
  return t * t * (3.0 - 2.0 * t);
}

vec3 to_srgb(vec3 linear) {
  linear = clamp(linear, 0.0, 1.0);
  return mix(
    linear * 12.92,
    1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055,
    greaterThan(linear, vec3(0.0031308))
  );
}

// sRGB 0-1 to linear, after rounding to a byte like the CPU's table does
vec3 from_srgb(vec3 srgb) {
  srgb = floor(clamp(srgb, 0.0, 1.0) * 255.0 + 0.5) / 255.0;
  return mix(
    srgb / 12.92,
    pow((srgb + 0.055) / 1.055, vec3(2.4)),
    greaterThan(srgb, vec3(0.04045))
  );
}

// ---------------------------------------------------------------------------
// Textures

float wrap(float value, uint mode) {
  if (mode == 1u) return value - floor(value);
  if (mode == 2u) {
    float period = value - 2.0 * floor(value / 2.0);
    return period > 1.0 ? 2.0 - period : period;
  }
  return saturate(value);
}

vec4 texel(uvec4 info, int x, int y) {
  int width = int(info.y);
  int height = int(info.z);
  x = clamp(x, 0, width - 1);
  y = clamp(y, 0, height - 1);
  return unpackUnorm4x8(words[info.x + uint(y * width + x)]);
}

// Reads texture `index` at (u, v): linear color and alpha
vec4 sample_texture(uint index, vec2 uv) {
  int base = int(floatBitsToUint(frame[FRAME_SIZE].w) + index * 3u);
  uvec4 info = floatBitsToUint(frame[base]);
  uint flags = info.w;
  vec3 point = vec3(uv, 1.0);
  float u = wrap(dot(frame[base + 1].xyz, point), (flags >> TEXTURE_WRAP_U_SHIFT) & 3u);
  float v = wrap(dot(frame[base + 2].xyz, point), (flags >> TEXTURE_WRAP_V_SHIFT) & 3u);
  // with flipY, the first row of the image is the top (v = 1)
  float x = u * float(info.y) - 0.5;
  float y = ((flags & TEXTURE_FLIP_Y) != 0u ? 1.0 - v : v) * float(info.z) - 0.5;
  vec4 value;
  if ((flags & TEXTURE_NEAREST) != 0u) {
    value = texel(info, int(floor(x + 0.5)), int(floor(y + 0.5)));
  } else {
    int left = int(floor(x));
    int top = int(floor(y));
    vec2 t = vec2(x - float(left), y - float(top));
    vec4 upper = mix(texel(info, left, top), texel(info, left + 1, top), t.x);
    vec4 lower = mix(texel(info, left, top + 1), texel(info, left + 1, top + 1), t.x);
    value = mix(upper, lower, t.y);
  }
  if ((flags & TEXTURE_SRGB) != 0u) value.rgb = from_srgb(value.rgb);
  return value;
}

// ---------------------------------------------------------------------------
// Lighting

// three.js's light falloff over distance
float attenuation(float distance, float cutoff, float decay) {
  float falloff = 1.0 / max(pow(distance, decay), 0.01);
  if (cutoff > 0.0) {
    float ratio = pow(distance / cutoff, 4.0);
    falloff *= pow(saturate(1.0 - ratio), 2.0);
  }
  return falloff;
}

// How much light a surface reflects towards the viewer (Blinn-Phong or GGX)
float specular_term(Draw draw, uint shading, vec3 n, vec3 l, vec3 e, float dot_nl) {
  vec3 h = l + e;
  float h_length = length(h);
  h = h_length > 0.0 ? h / h_length : h;
  float dot_nh = saturate(dot(n, h));
  if (shading == SHADING_PHONG) {
    float shininess = draw.specular.w;
    // three.js: G = 1/4, D = (shininess / 2 + 1) / π · (N·H)^shininess
    return 0.25 * RECIPROCAL_PI * (shininess * 0.5 + 1.0) * pow(dot_nh, shininess);
  }
  // GGX, as in MeshStandardMaterial
  float roughness = max(draw.extra.x, 0.0525);
  float a2 = pow(roughness, 4.0);
  float dot_nv = saturate(dot(n, e));
  float nl = saturate(dot_nl);
  float denominator = dot_nh * dot_nh * (a2 - 1.0) + 1.0;
  float distribution = a2 * RECIPROCAL_PI / (denominator * denominator);
  float gv = nl * sqrt(a2 + (1.0 - a2) * dot_nv * dot_nv);
  float gl = dot_nv * sqrt(a2 + (1.0 - a2) * nl * nl);
  float visibility = 0.5 / max(gv + gl, 1e-6);
  return distribution * visibility;
}

// The light gathered so far: incoming (times the diffuse color later) and reflected
struct Light {
  vec3 incoming;
  vec3 reflected;
};

void direct(
  inout Light light, Draw draw, uint shading, vec3 n, vec3 e, vec3 specular_color,
  vec3 l, vec3 color
) {
  float dot_nl = dot(n, l);
  float weight = shading == SHADING_TOON
    ? (dot_nl * 0.5 + 0.5 < 0.7 ? 0.7 : 1.0)
    : max(dot_nl, 0.0);
  if (weight <= 0.0) return;
  light.incoming += color * weight;
  if (shading != SHADING_PHONG && shading != SHADING_STANDARD) return;
  float specular = specular_term(draw, shading, n, l, e, dot_nl);
  if (specular <= 0.0) return;
  // Schlick's Fresnel: reflections get stronger at grazing angles
  vec3 h = l + e;
  float h_length = length(h);
  h = h_length > 0.0 ? h / h_length : h;
  float fresnel = pow(1.0 - saturate(dot(e, h)), 5.0);
  light.reflected += color * weight * specular
    * (specular_color + (1.0 - specular_color) * fresnel);
}

// The lit color: diffuse light, reflections and emissive light
vec3 lit(Draw draw, uint shading, vec3 base, vec3 n) {
  vec3 to_camera = frame[FRAME_CAMERA].xyz - v_position;
  float eye_length = length(to_camera);
  vec3 e = eye_length > 0.0 ? to_camera / eye_length : to_camera;

  // metals have no diffuse color, and tint their reflections instead
  vec3 diffuse = base;
  vec3 specular_color = draw.specular.rgb;
  if (shading == SHADING_STANDARD) {
    float metalness = draw.extra.y;
    diffuse = base * (1.0 - metalness);
    specular_color = 0.04 + (base - 0.04) * metalness;
  }

  uvec4 counts = floatBitsToUint(frame[FRAME_COUNTS]);
  int i = int(floatBitsToUint(frame[FRAME_SIZE].z));
  Light light = Light(frame[FRAME_AMBIENT].rgb, vec3(0));
  for (uint k = 0u; k < counts.x; k++, i += 3) {
    vec3 sky = frame[i].rgb;
    vec3 ground = frame[i + 1].rgb;
    float weight = 0.5 * dot(n, frame[i + 2].xyz) + 0.5;
    light.incoming += ground + (sky - ground) * weight;
  }
  for (uint k = 0u; k < counts.y; k++, i += 2) {
    direct(light, draw, shading, n, e, specular_color, frame[i].xyz, frame[i + 1].rgb);
  }
  for (uint k = 0u; k < counts.z; k++, i += 2) {
    vec3 to_light = frame[i].xyz - v_position;
    float distance = length(to_light);
    if (distance == 0.0) distance = 1.0;
    float falloff = attenuation(distance, frame[i].w, frame[i + 1].w);
    direct(light, draw, shading, n, e, specular_color, to_light / distance, frame[i + 1].rgb * falloff);
  }
  for (uint k = 0u; k < counts.w; k++, i += 4) {
    vec3 to_light = frame[i].xyz - v_position;
    float distance = length(to_light);
    if (distance == 0.0) distance = 1.0;
    vec3 l = to_light / distance;
    float cone = smooth_step(frame[i + 1].w, frame[i + 3].x, dot(l, frame[i + 1].xyz));
    if (cone <= 0.0) continue;
    float falloff = attenuation(distance, frame[i].w, frame[i + 2].w) * cone;
    direct(light, draw, shading, n, e, specular_color, l, frame[i + 2].rgb * falloff);
  }

  // Lambert: the diffuse color times the light, divided by π like three.js does
  return diffuse * light.incoming * RECIPROCAL_PI + light.reflected + draw.emissive.rgb;
}

vec3 apply_fog(vec3 color) {
  float kind = frame[FRAME_FOG_COLOR].w;
  if (kind == 0.0) return color;
  // the distance along the view direction
  float depth = -(
    frame[FRAME_VIEW].z * v_position.x +
    frame[FRAME_VIEW + 1].z * v_position.y +
    frame[FRAME_VIEW + 2].z * v_position.z +
    frame[FRAME_VIEW + 3].z
  );
  vec3 fog = frame[FRAME_FOG].xyz;
  float amount = kind == 2.0
    ? 1.0 - exp(-fog.z * fog.z * depth * depth)
    : smooth_step(fog.x, fog.y, depth);
  return color + (frame[FRAME_FOG_COLOR].rgb - color) * amount;
}

// ---------------------------------------------------------------------------

void main() {
  Draw draw = draws[constants.draw];
  uint kind = draw.geometry.z;
  uint flags = draw.material.y;
  bool blend = (flags & FLAG_BLEND) != 0u;
  float alpha_test = draw.emissive.w;
  // lines and points aren't lit
  uint shading = kind == KIND_TRIANGLES ? draw.material.x : SHADING_BASIC;

  // which side of a triangle this is, and whether the material draws it
  float facing = 1.0;
  if (kind == KIND_TRIANGLES) {
    uint side = (flags >> SIDE_SHIFT) & 3u;
    bool front = gl_FrontFacing != ((flags & FLAG_MIRRORED) != 0u);
    if (side == FRONT_SIDE && !front) discard;
    if (side == BACK_SIDE && front) discard;
    // back faces are lit from behind: their normals point the other way
    if (side == BACK_SIDE || (side == DOUBLE_SIDE && !front)) facing = -1.0;
  }

  // the surface's own color
  vec4 base = draw.color * v_color;
  if (draw.material.z != NO_TEXTURE) base *= sample_texture(draw.material.z, v_uv);

  // the normal, facing the viewer on double-sided surfaces
  vec3 n;
  if ((flags & FLAG_FLAT) != 0u || (flags & FLAG_HAS_NORMALS) == 0u) {
    // the triangle's own normal; for a visible side it faces the camera
    n = normalize(cross(dFdx(v_position), dFdy(v_position)));
    if (dot(n, frame[FRAME_CAMERA].xyz - v_position) < 0.0) n = -n;
  } else {
    float n_length = length(v_normal);
    n = (n_length > 0.0 ? v_normal / n_length : v_normal) * facing;
  }

  vec3 color;
  float alpha = base.a;
  if (shading == SHADING_NORMAL || shading == SHADING_MATCAP) {
    // the normal in view space
    mat3 view = mat3(frame[FRAME_VIEW].xyz, frame[FRAME_VIEW + 1].xyz, frame[FRAME_VIEW + 2].xyz);
    vec3 view_normal = view * n;
    if (shading == SHADING_NORMAL) {
      // three.js shows the normal's components directly as sRGB colors
      alpha = draw.color.a;
      if (alpha < alpha_test || (blend && alpha <= 0.0)) discard;
      out_color = vec4(
        floor(clamp(view_normal * 0.5 + 0.5, 0.0, 1.0) * 255.0 + 0.5) / 255.0,
        blend ? alpha : 1.0
      );
    } else {
      color = base.rgb;
      if (draw.material.w != NO_TEXTURE) {
        color *= sample_texture(draw.material.w, view_normal.xy * 0.495 + 0.5).rgb;
      }
    }
  } else if (shading == SHADING_BASIC) {
    color = base.rgb;
  } else {
    color = lit(draw, shading, base.rgb, n);
  }

  if (shading != SHADING_NORMAL) {
    if (alpha < alpha_test || (blend && alpha <= 0.0)) discard;
    if ((flags & FLAG_FOG) != 0u) color = apply_fog(color);
    out_color = vec4(to_srgb(color), blend ? alpha : 1.0);
  }

  out_depth = gl_FragCoord.z * 2.0 - 1.0;
  out_motion = vec2(0);
  if (v_previous.z > 0.0) {
    vec2 size = frame_size();
    vec2 before = vec2(
      (v_previous.x / v_previous.z * 0.5 + 0.5) * size.x,
      (0.5 - v_previous.y / v_previous.z * 0.5) * size.y
    );
    // where this point would be without the jitter, minus where it was
    out_motion = gl_FragCoord.xy - frame_jitter() - before;
  }
}
