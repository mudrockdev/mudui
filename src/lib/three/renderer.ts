/**
 * A software renderer for three.js scenes: it draws a `Scene` as seen by a
 * `Camera` into RGBA pixels on the CPU, so 3D works in a terminal, where
 * there is no WebGL.
 *
 * It follows three.js's own shading formulas, so a scene looks close to how
 * `WebGLRenderer` draws it. What it supports:
 *
 * - Meshes (including `InstancedMesh`), lines (`Line`, `LineSegments`,
 *   `LineLoop`) and points (`Points`)
 * - `MeshBasicMaterial`, `MeshLambertMaterial`, `MeshPhongMaterial`,
 *   `MeshStandardMaterial`, `MeshPhysicalMaterial`, `MeshToonMaterial`,
 *   `MeshNormalMaterial`, `MeshMatcapMaterial`, `LineBasicMaterial`,
 *   `PointsMaterial`; with `color`, `map`, `vertexColors`, `emissive`,
 *   `opacity`/`transparent`, `alphaTest`, `side`, `flatShading`,
 *   `wireframe`, `depthTest`/`depthWrite` and `fog`
 * - Ambient, hemisphere, directional, point and spot lights
 * - `Fog` and `FogExp2`, a `Color` as `scene.background`
 *
 * Not supported: shadows, environment maps, normal/bump/roughness maps,
 * skinning and morph targets (meshes are drawn in their rest pose), and
 * custom shaders.
 *
 * Besides the colors, each frame has the depth and the screen-space motion
 * of every pixel, which frame generation uses.
 */
import {
  Color,
  Frustum,
  Matrix3,
  Matrix4,
  Sphere,
  Vector3,
  type BufferAttribute,
  type BufferGeometry,
  type Camera,
  type InterleavedBufferAttribute,
  type Material,
  type Object3D,
  type Scene,
  type Texture,
} from "three";
import type { RgbaImage } from "../renderer/image.js";

/** A rendered frame: colors, plus depth and motion for frame generation */
export interface RenderedFrame extends RgbaImage {
  /**
   * The depth of each pixel, from -1 (near plane) to 1 (far plane), and
   * `Infinity` where nothing was drawn
   */
  readonly depth: Float32Array;
  /**
   * How far each pixel moved since the previous frame, in pixels: an x and a
   * y value per pixel. Only opaque surfaces have motion; elsewhere it's 0.
   */
  readonly motion: Float32Array;
}

/** Statistics about the last frame */
export interface RenderInfo {
  /** Objects drawn (after leaving out those outside the view) */
  objects: number;
  /** Triangles sent to the rasterizer */
  triangles: number;
  /** Time spent in `render()`, in milliseconds */
  time: number;
}

type Attribute = BufferAttribute | InterleavedBufferAttribute;

// texture settings, as numbers so this file doesn't need more three.js imports
const REPEAT_WRAPPING = 1000;
const MIRRORED_REPEAT_WRAPPING = 1002;
const NEAREST_FILTER = 1003;
const FRONT_SIDE = 0;
const BACK_SIDE = 1;
const DOUBLE_SIDE = 2;

/** Per-vertex values interpolated across triangles (see `V_*`) */
const VARYINGS = 15;
const V_POSITION = 0; // world position (3)
const V_NORMAL = 3; // world normal (3)
const V_UV = 6; // texture coordinates (2)
const V_COLOR = 8; // vertex color, linear (4)
const V_PREVIOUS = 12; // clip position in the previous frame: x, y, w (3)
/** A clipped vertex: clip position (4), then the varyings */
const STRIDE = 4 + VARYINGS;

const RECIPROCAL_PI = 1 / Math.PI;

/** Linear to sRGB, for 4096 steps between 0 and 1 */
const TO_SRGB = new Uint8Array(4096);
for (let i = 0; i < 4096; i++) {
  const c = i / 4095;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  TO_SRGB[i] = Math.round(s * 255);
}
/** sRGB bytes to linear */
const FROM_SRGB = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  FROM_SRGB[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function to_srgb(linear: number): number {
  if (!(linear > 0)) return 0;
  if (linear >= 1) return 255;
  return TO_SRGB[(linear * 4095 + 0.5) | 0];
}

function saturate(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(low: number, high: number, value: number): number {
  const t = saturate((value - low) / (high - low));
  return t * t * (3 - 2 * t);
}

/** Lights in world space, gathered once per frame */
interface Lights {
  ambient: [number, number, number];
  hemisphere: { sky: Vector3; ground: Vector3; up: Vector3 }[];
  directional: { direction: Vector3; color: Vector3 }[];
  point: {
    position: Vector3;
    color: Vector3;
    distance: number;
    decay: number;
  }[];
  spot: {
    position: Vector3;
    direction: Vector3;
    color: Vector3;
    distance: number;
    decay: number;
    coneCos: number;
    penumbraCos: number;
  }[];
}

type Shading =
  "basic" | "lambert" | "phong" | "standard" | "toon" | "normal" | "matcap";

/** A material's settings, read once per draw */
interface Surface {
  shading: Shading;
  /** Linear diffuse color and opacity */
  r: number;
  g: number;
  b: number;
  opacity: number;
  emissive: [number, number, number];
  map: Sampler | null;
  matcap: Sampler | null;
  vertexColors: boolean;
  flat: boolean;
  side: number;
  blend: boolean;
  alphaTest: number;
  depthTest: boolean;
  depthWrite: boolean;
  fog: boolean;
  // Phong
  specular: [number, number, number];
  shininess: number;
  // Standard
  roughness: number;
  metalness: number;
}

/** Reads a texture's pixels */
interface Sampler {
  data: ArrayLike<number>;
  /** 255 for byte data, 1 for float data */
  scale: number;
  width: number;
  height: number;
  srgb: boolean;
  flipY: boolean;
  nearest: boolean;
  wrapS: number;
  wrapT: number;
  /** The texture's UV transform (offset, repeat, rotation), as a 3×3 matrix */
  matrix: ArrayLike<number>;
}

/** An object to draw, with the material (and group) to draw it with */
interface Item {
  object: Object3D;
  geometry: BufferGeometry;
  material: Material;
  start: number;
  end: number;
  z: number;
}

const _vector = new Vector3();
const _sphere = new Sphere();
const _instance = new Matrix4();
const _world = new Matrix4();
const _previous_world = new Matrix4();

export class SoftwareRenderer {
  width = 1;
  height = 1;
  /** The background where the scene has none (default black) */
  readonly clearColor = new Color(0x000000);
  /**
   * The opacity of that background (default 0: transparent, so the terminal's
   * own background shows around the scene)
   */
  clearAlpha = 0;
  /** Statistics about the last frame */
  readonly info: RenderInfo = { objects: 0, triangles: 0, time: 0 };

  /** Two sets of buffers, used in turn, so the previous frame stays intact */
  #buffers: {
    pixels: Uint8Array;
    depth: Float32Array;
    motion: Float32Array;
  }[] = [];
  #current = 0;

  #view_projection = new Matrix4();
  #previous_view_projection: Matrix4 | null = null;
  #previous_worlds = new WeakMap<Object3D, Matrix4>();
  #frustum = new Frustum();
  #camera_position = new Vector3();
  #view = new Matrix4();
  #normal_matrix = new Matrix3();
  #fog: {
    color: [number, number, number];
    near: number;
    far: number;
    density: number;
  } | null = null;
  #lights: Lights = {
    ambient: [0, 0, 0],
    hemisphere: [],
    directional: [],
    point: [],
    spot: [],
  };

  // per-draw scratch space
  #clip = new Float32Array(0);
  #varyings = new Float32Array(0);
  #polygon = new Float32Array(STRIDE * 8);
  #polygon_out = new Float32Array(STRIDE * 8);
  #fragment = new Float32Array(VARYINGS);
  #rgba = new Float32Array(4);
  #face_normal = new Float32Array(3);
  #texel = new Float32Array(4);

  // the frame being drawn
  #pixels: Uint8Array = new Uint8Array(0);
  #depth: Float32Array = new Float32Array(0);
  #motion: Float32Array = new Float32Array(0);

  constructor(width = 1, height = 1) {
    this.setSize(width, height);
  }

  /** Sets the size of the frames, in pixels */
  setSize(width: number, height: number): void {
    width = Math.max(1, Math.floor(width));
    height = Math.max(1, Math.floor(height));
    if (width === this.width && height === this.height && this.#buffers.length)
      return;
    this.width = width;
    this.height = height;
    const size = width * height;
    this.#buffers = [0, 1].map(() => ({
      pixels: new Uint8Array(size * 4),
      depth: new Float32Array(size),
      motion: new Float32Array(size * 2),
    }));
    // motion across a size change would be meaningless
    this.#previous_view_projection = null;
  }

  /** Sets the background used where the scene has none */
  setClearColor(color: Color | string | number, alpha = 1): void {
    this.clearColor.set(color);
    this.clearAlpha = alpha;
  }

  /**
   * Draws the scene. The returned frame's buffers are reused two frames
   * later, so copy the pixels if you keep a frame for longer.
   */
  render(scene: Scene, camera: Camera): RenderedFrame {
    const started = performance.now();
    this.#current = 1 - this.#current;
    const buffers = this.#buffers[this.#current];
    this.#pixels = buffers.pixels;
    this.#depth = buffers.depth;
    this.#motion = buffers.motion;

    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    if (camera.parent === null && camera.matrixWorldAutoUpdate)
      camera.updateMatrixWorld();

    this.#view.copy(camera.matrixWorldInverse);
    this.#view_projection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    this.#frustum.setFromProjectionMatrix(this.#view_projection);
    this.#camera_position.setFromMatrixPosition(camera.matrixWorld);
    this.#clear(scene);
    this.#gather_lights(scene);
    this.#gather_fog(scene);

    const items = this.#gather_items(scene, camera);
    this.info.objects = new Set(items.map((item) => item.object)).size;
    this.info.triangles = 0;
    for (const item of items) this.#draw(item);

    // remember where everything was, for the next frame's motion
    for (const item of items) {
      const previous = this.#previous_worlds.get(item.object);
      if (previous) previous.copy(item.object.matrixWorld);
      else
        this.#previous_worlds.set(item.object, item.object.matrixWorld.clone());
    }
    this.#previous_view_projection ??= new Matrix4();
    this.#previous_view_projection.copy(this.#view_projection);

    this.info.time = performance.now() - started;
    return {
      width: this.width,
      height: this.height,
      pixels: this.#pixels,
      depth: this.#depth,
      motion: this.#motion,
    };
  }

  /** Releases the buffers */
  dispose(): void {
    this.#buffers = [];
    this.#clip = new Float32Array(0);
    this.#varyings = new Float32Array(0);
  }

  #clear(scene: Scene) {
    const background = scene.background as Color | null;
    const color =
      background && (background as Color).isColor
        ? background
        : this.clearColor;
    const alpha =
      background && (background as Color).isColor
        ? 255
        : Math.round(saturate(this.clearAlpha) * 255);
    const r = to_srgb(color.r);
    const g = to_srgb(color.g);
    const b = to_srgb(color.b);
    const pixels = this.#pixels;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
      pixels[i + 3] = alpha;
    }
    this.#depth.fill(Infinity);
    this.#motion.fill(0);
  }

  #gather_lights(scene: Scene) {
    const lights: Lights = {
      ambient: [0, 0, 0],
      hemisphere: [],
      directional: [],
      point: [],
      spot: [],
    };
    const color_of = (light: any) =>
      new Vector3(light.color.r, light.color.g, light.color.b).multiplyScalar(
        light.intensity,
      );
    scene.traverseVisible((object: any) => {
      if (!object.isLight) return;
      if (object.isAmbientLight) {
        lights.ambient[0] += object.color.r * object.intensity;
        lights.ambient[1] += object.color.g * object.intensity;
        lights.ambient[2] += object.color.b * object.intensity;
      } else if (object.isHemisphereLight) {
        lights.hemisphere.push({
          sky: color_of(object),
          ground: new Vector3(
            object.groundColor.r,
            object.groundColor.g,
            object.groundColor.b,
          ).multiplyScalar(object.intensity),
          up: new Vector3()
            .setFromMatrixPosition(object.matrixWorld)
            .normalize(),
        });
      } else if (object.isDirectionalLight || object.isSpotLight) {
        // a target that isn't in the scene is never updated by it
        if (!object.target.parent) object.target.updateMatrixWorld();
        const position = new Vector3().setFromMatrixPosition(
          object.matrixWorld,
        );
        const target = new Vector3().setFromMatrixPosition(
          object.target.matrixWorld,
        );
        const direction = position.clone().sub(target).normalize();
        if (object.isDirectionalLight)
          lights.directional.push({ direction, color: color_of(object) });
        else
          lights.spot.push({
            position,
            direction,
            color: color_of(object),
            distance: object.distance,
            decay: object.decay,
            coneCos: Math.cos(object.angle),
            penumbraCos: Math.cos(object.angle * (1 - object.penumbra)),
          });
      } else if (object.isPointLight) {
        lights.point.push({
          position: new Vector3().setFromMatrixPosition(object.matrixWorld),
          color: color_of(object),
          distance: object.distance,
          decay: object.decay,
        });
      }
    });
    this.#lights = lights;
  }

  #gather_fog(scene: Scene) {
    const fog = scene.fog as any;
    if (!fog) {
      this.#fog = null;
      return;
    }
    this.#fog = {
      color: [fog.color.r, fog.color.g, fog.color.b],
      near: fog.isFog ? fog.near : 0,
      far: fog.isFog ? fog.far : 0,
      density: fog.isFogExp2 ? fog.density : 0,
    };
  }

  /** The things to draw, in the order three.js draws them */
  #gather_items(scene: Scene, camera: Camera): Item[] {
    const opaque: Item[] = [];
    const transparent: Item[] = [];
    scene.traverseVisible((object: any) => {
      if (!(object.isMesh || object.isLine || object.isPoints)) return;
      if (!camera.layers.test(object.layers)) return;
      const geometry: BufferGeometry = object.geometry;
      if (!geometry?.attributes?.position) return;

      if (object.frustumCulled && !object.isInstancedMesh) {
        if (!geometry.boundingSphere) geometry.computeBoundingSphere();
        _sphere.copy(geometry.boundingSphere!).applyMatrix4(object.matrixWorld);
        if (!this.#frustum.intersectsSphere(_sphere)) return;
      }

      _vector
        .setFromMatrixPosition(object.matrixWorld)
        .applyMatrix4(this.#view_projection);
      const z = _vector.z;
      const count = geometry.index
        ? geometry.index.count
        : geometry.attributes.position.count;
      const range_start = geometry.drawRange.start;
      const range_end = Math.min(count, range_start + geometry.drawRange.count);
      const add = (material: Material, start: number, end: number) => {
        if (!material?.visible || end <= start) return;
        const item = { object, geometry, material, start, end, z };
        (material.transparent ? transparent : opaque).push(item);
      };

      if (Array.isArray(object.material)) {
        for (const group of geometry.groups)
          add(
            object.material[group.materialIndex ?? 0],
            Math.max(range_start, group.start),
            Math.min(range_end, group.start + group.count),
          );
      } else add(object.material, range_start, range_end);
    });

    const order = (a: Item, b: Item) =>
      a.object.renderOrder - b.object.renderOrder;
    opaque.sort((a, b) => order(a, b) || a.z - b.z);
    transparent.sort((a, b) => order(a, b) || b.z - a.z);
    return opaque.concat(transparent);
  }

  #draw(item: Item) {
    const object = item.object as any;
    const surface = read_surface(item.material);
    const instances = object.isInstancedMesh ? object.count : 1;
    const previous = this.#previous_worlds.get(object) ?? object.matrixWorld;
    for (let instance = 0; instance < instances; instance++) {
      _world.copy(object.matrixWorld);
      _previous_world.copy(previous);
      if (object.isInstancedMesh) {
        object.getMatrixAt(instance, _instance);
        _world.multiply(_instance);
        _previous_world.multiply(_instance);
      }
      this.#transform(item.geometry, surface);
      if (object.isMesh && !surface_wireframe(item.material))
        this.#draw_triangles(item, surface);
      else if (object.isPoints) this.#draw_points(item, surface);
      else this.#draw_lines(item, surface, object.isMesh);
    }
  }

  /** Moves every vertex of the geometry into clip space, and gathers its varyings */
  #transform(geometry: BufferGeometry, surface: Surface) {
    const position = geometry.attributes.position as Attribute;
    const normal = geometry.attributes.normal as Attribute | undefined;
    const uv = geometry.attributes.uv as Attribute | undefined;
    const color = surface.vertexColors
      ? (geometry.attributes.color as Attribute | undefined)
      : undefined;
    const count = position.count;
    if (this.#clip.length < count * 4) {
      this.#clip = new Float32Array(count * 4);
      this.#varyings = new Float32Array(count * VARYINGS);
    }
    const clip = this.#clip;
    const varyings = this.#varyings;
    const w = _world.elements;
    const vp = this.#view_projection.elements;
    const previous = _previous_world.elements;
    const pvp = (this.#previous_view_projection ?? this.#view_projection)
      .elements;
    const n = this.#normal_matrix.getNormalMatrix(_world).elements;

    for (let i = 0; i < count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      // world position
      const wx = w[0] * x + w[4] * y + w[8] * z + w[12];
      const wy = w[1] * x + w[5] * y + w[9] * z + w[13];
      const wz = w[2] * x + w[6] * y + w[10] * z + w[14];
      const c = i * 4;
      clip[c] = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
      clip[c + 1] = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
      clip[c + 2] = vp[2] * wx + vp[6] * wy + vp[10] * wz + vp[14];
      clip[c + 3] = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];

      const v = i * VARYINGS;
      varyings[v + V_POSITION] = wx;
      varyings[v + V_POSITION + 1] = wy;
      varyings[v + V_POSITION + 2] = wz;

      if (normal) {
        const nx = normal.getX(i);
        const ny = normal.getY(i);
        const nz = normal.getZ(i);
        varyings[v + V_NORMAL] = n[0] * nx + n[3] * ny + n[6] * nz;
        varyings[v + V_NORMAL + 1] = n[1] * nx + n[4] * ny + n[7] * nz;
        varyings[v + V_NORMAL + 2] = n[2] * nx + n[5] * ny + n[8] * nz;
      }
      if (uv) {
        varyings[v + V_UV] = uv.getX(i);
        varyings[v + V_UV + 1] = uv.getY(i);
      }
      if (color) {
        varyings[v + V_COLOR] = color.getX(i);
        varyings[v + V_COLOR + 1] = color.getY(i);
        varyings[v + V_COLOR + 2] = color.getZ(i);
        varyings[v + V_COLOR + 3] = color.itemSize === 4 ? color.getW(i) : 1;
      } else {
        varyings[v + V_COLOR] =
          varyings[v + V_COLOR + 1] =
          varyings[v + V_COLOR + 2] =
            1;
        varyings[v + V_COLOR + 3] = 1;
      }

      // where the vertex was in the previous frame
      const px =
        previous[0] * x + previous[4] * y + previous[8] * z + previous[12];
      const py =
        previous[1] * x + previous[5] * y + previous[9] * z + previous[13];
      const pz =
        previous[2] * x + previous[6] * y + previous[10] * z + previous[14];
      varyings[v + V_PREVIOUS] =
        pvp[0] * px + pvp[4] * py + pvp[8] * pz + pvp[12];
      varyings[v + V_PREVIOUS + 1] =
        pvp[1] * px + pvp[5] * py + pvp[9] * pz + pvp[13];
      varyings[v + V_PREVIOUS + 2] =
        pvp[3] * px + pvp[7] * py + pvp[11] * pz + pvp[15];
    }
    this.#has_normals = !!normal;
  }

  #has_normals = false;

  /** Copies vertex `index` into the polygon scratch at slot `slot` */
  #load(polygon: Float32Array, slot: number, index: number) {
    const o = slot * STRIDE;
    polygon[o] = this.#clip[index * 4];
    polygon[o + 1] = this.#clip[index * 4 + 1];
    polygon[o + 2] = this.#clip[index * 4 + 2];
    polygon[o + 3] = this.#clip[index * 4 + 3];
    polygon.set(
      this.#varyings.subarray(index * VARYINGS, (index + 1) * VARYINGS),
      o + 4,
    );
  }

  /**
   * Cuts the polygon at the near plane (z = -w): the part behind the camera
   * would project to nonsense. Returns the number of vertices left.
   */
  #clip_near(count: number): number {
    const input = this.#polygon;
    const output = this.#polygon_out;
    let out = 0;
    for (let i = 0; i < count; i++) {
      const a = i * STRIDE;
      const b = ((i + 1) % count) * STRIDE;
      const da = input[a + 2] + input[a + 3];
      const db = input[b + 2] + input[b + 3];
      if (da >= 0) {
        output.set(input.subarray(a, a + STRIDE), out * STRIDE);
        out++;
      }
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        const o = out * STRIDE;
        for (let k = 0; k < STRIDE; k++)
          output[o + k] = input[a + k] + (input[b + k] - input[a + k]) * t;
        out++;
      }
    }
    this.#polygon.set(output.subarray(0, out * STRIDE));
    return out;
  }

  #draw_triangles(item: Item, surface: Surface) {
    const index = item.geometry.index;
    const end = item.end - ((item.end - item.start) % 3);
    const mirrored = _world.determinant() < 0;
    const polygon = this.#polygon;
    for (let i = item.start; i < end; i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const c = index ? index.getX(i + 2) : i + 2;
      this.#load(polygon, 0, a);
      this.#load(polygon, 1, b);
      this.#load(polygon, 2, c);
      this.info.triangles++;

      // the face normal, for flat shading and geometry without normals
      if (surface.flat || !this.#has_normals)
        this.#compute_face_normal(mirrored);

      let count = 3;
      const behind =
        polygon[2] + polygon[3] < 0 ||
        polygon[STRIDE + 2] + polygon[STRIDE + 3] < 0 ||
        polygon[2 * STRIDE + 2] + polygon[2 * STRIDE + 3] < 0;
      if (behind) {
        count = this.#clip_near(3);
        if (count < 3) continue;
      }
      for (let k = 1; k + 1 < count; k++)
        this.#fill(0, k * STRIDE, (k + 1) * STRIDE, surface, mirrored);
    }
  }

  #compute_face_normal(mirrored: boolean) {
    const p = this.#polygon;
    const o0 = 4 + V_POSITION;
    const o1 = STRIDE + 4 + V_POSITION;
    const o2 = 2 * STRIDE + 4 + V_POSITION;
    const ux = p[o1] - p[o0];
    const uy = p[o1 + 1] - p[o0 + 1];
    const uz = p[o1 + 2] - p[o0 + 2];
    const vx = p[o2] - p[o0];
    const vy = p[o2 + 1] - p[o0 + 1];
    const vz = p[o2 + 2] - p[o0 + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    const sign = mirrored ? -1 : 1;
    nx = (nx / length) * sign;
    ny = (ny / length) * sign;
    nz = (nz / length) * sign;
    this.#face_normal[0] = nx;
    this.#face_normal[1] = ny;
    this.#face_normal[2] = nz;
  }

  /** Rasterizes one triangle of the polygon scratch (offsets `a`, `b`, `c`) */
  #fill(a: number, b: number, c: number, surface: Surface, mirrored: boolean) {
    const p = this.#polygon;
    const width = this.width;
    const height = this.height;

    const iw0 = 1 / p[a + 3];
    const iw1 = 1 / p[b + 3];
    const iw2 = 1 / p[c + 3];
    const x0 = (p[a] * iw0 * 0.5 + 0.5) * width;
    const y0 = (0.5 - p[a + 1] * iw0 * 0.5) * height;
    const x1 = (p[b] * iw1 * 0.5 + 0.5) * width;
    const y1 = (0.5 - p[b + 1] * iw1 * 0.5) * height;
    const x2 = (p[c] * iw2 * 0.5 + 0.5) * width;
    const y2 = (0.5 - p[c + 1] * iw2 * 0.5) * height;
    const z0 = p[a + 2] * iw0;
    const z1 = p[b + 2] * iw1;
    const z2 = p[c + 2] * iw2;

    // counter-clockwise in three.js (y up) is clockwise on screen (y down)
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area === 0 || !Number.isFinite(area)) return;
    const front = area < 0 !== mirrored;
    if (surface.side === FRONT_SIDE && !front) return;
    if (surface.side === BACK_SIDE && front) return;
    // back faces are lit from behind: their normals point the other way
    const facing =
      surface.side === BACK_SIDE || (surface.side === DOUBLE_SIDE && !front)
        ? -1
        : 1;

    const min_x = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const max_x = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)));
    const min_y = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const max_y = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (min_x > max_x || min_y > max_y) return;

    const inverse_area = 1 / area;
    const fragment = this.#fragment;
    const rgba = this.#rgba;
    const pixels = this.#pixels;
    const depth = this.#depth;
    const motion = this.#motion;
    const va = a + 4;
    const vb = b + 4;
    const vc = c + 4;

    for (let y = min_y; y <= max_y; y++) {
      const cy = y + 0.5;
      for (let x = min_x; x <= max_x; x++) {
        const cx = x + 0.5;
        // barycentric coordinates
        const l0 =
          ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) * inverse_area;
        const l1 =
          ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) * inverse_area;
        const l2 = 1 - l0 - l1;
        if (l0 < 0 || l1 < 0 || l2 < 0) continue;

        const z = l0 * z0 + l1 * z1 + l2 * z2;
        if (z < -1 || z > 1) continue;
        const i = y * width + x;
        if (surface.depthTest && z >= depth[i]) continue;

        // perspective-correct interpolation of the varyings
        const w0 = l0 * iw0;
        const w1 = l1 * iw1;
        const w2 = l2 * iw2;
        const scale = 1 / (w0 + w1 + w2);
        for (let k = 0; k < VARYINGS; k++)
          fragment[k] =
            (p[va + k] * w0 + p[vb + k] * w1 + p[vc + k] * w2) * scale;

        this.#shade(surface, fragment, facing, rgba);
        if (rgba[3] < surface.alphaTest || (surface.blend && rgba[3] <= 0))
          continue;
        this.#write(i, rgba, surface.blend);

        if (surface.depthWrite) {
          depth[i] = z;
          const pw = fragment[V_PREVIOUS + 2];
          if (pw > 0) {
            motion[i * 2] =
              cx - ((fragment[V_PREVIOUS] / pw) * 0.5 + 0.5) * width;
            motion[i * 2 + 1] =
              cy - (0.5 - (fragment[V_PREVIOUS + 1] / pw) * 0.5) * height;
          }
        }
      }
    }
  }

  /** Writes a linear color into the frame, blending it over what is there if asked */
  #write(i: number, rgba: Float32Array, blend: boolean) {
    const pixels = this.#pixels;
    const o = i * 4;
    const r = to_srgb(rgba[0]);
    const g = to_srgb(rgba[1]);
    const b = to_srgb(rgba[2]);
    if (!blend) {
      pixels[o] = r;
      pixels[o + 1] = g;
      pixels[o + 2] = b;
      pixels[o + 3] = 255;
      return;
    }
    // like WebGL, transparent surfaces blend in sRGB
    const alpha = saturate(rgba[3]);
    const keep = 1 - alpha;
    pixels[o] = r * alpha + pixels[o] * keep + 0.5;
    pixels[o + 1] = g * alpha + pixels[o + 1] * keep + 0.5;
    pixels[o + 2] = b * alpha + pixels[o + 2] * keep + 0.5;
    pixels[o + 3] = Math.round((alpha + (pixels[o + 3] / 255) * keep) * 255);
  }

  /** Computes the linear color and opacity of a point on a surface */
  #shade(surface: Surface, f: Float32Array, facing: number, out: Float32Array) {
    // the surface's own color
    let r = surface.r * f[V_COLOR];
    let g = surface.g * f[V_COLOR + 1];
    let b = surface.b * f[V_COLOR + 2];
    let alpha = surface.opacity * f[V_COLOR + 3];
    if (surface.map) {
      const t = sample(surface.map, f[V_UV], f[V_UV + 1], this.#texel);
      r *= t[0];
      g *= t[1];
      b *= t[2];
      alpha *= t[3];
    }

    // the normal, facing the viewer on double-sided surfaces
    let nx: number, ny: number, nz: number;
    if (surface.flat || !this.#has_normals) {
      nx = this.#face_normal[0];
      ny = this.#face_normal[1];
      nz = this.#face_normal[2];
    } else {
      nx = f[V_NORMAL];
      ny = f[V_NORMAL + 1];
      nz = f[V_NORMAL + 2];
      const length = Math.hypot(nx, ny, nz) || 1;
      nx /= length;
      ny /= length;
      nz /= length;
    }
    nx *= facing;
    ny *= facing;
    nz *= facing;

    const shading = surface.shading;
    if (shading === "normal" || shading === "matcap") {
      // the normal in view space
      const v = this.#view.elements;
      const vx = v[0] * nx + v[4] * ny + v[8] * nz;
      const vy = v[1] * nx + v[5] * ny + v[9] * nz;
      const vz = v[2] * nx + v[6] * ny + v[10] * nz;
      if (shading === "normal") {
        // three.js shows the normal's components directly as sRGB colors
        out[0] = FROM_SRGB[Math.round(saturate(vx * 0.5 + 0.5) * 255)];
        out[1] = FROM_SRGB[Math.round(saturate(vy * 0.5 + 0.5) * 255)];
        out[2] = FROM_SRGB[Math.round(saturate(vz * 0.5 + 0.5) * 255)];
        out[3] = surface.opacity;
        return;
      }
      if (surface.matcap) {
        const t = sample(
          surface.matcap,
          vx * 0.495 + 0.5,
          vy * 0.495 + 0.5,
          this.#texel,
        );
        r *= t[0];
        g *= t[1];
        b *= t[2];
      }
      this.#finish(r, g, b, alpha, f, out, surface);
      return;
    }

    if (shading === "basic") {
      this.#finish(r, g, b, alpha, f, out, surface);
      return;
    }

    const px = f[V_POSITION];
    const py = f[V_POSITION + 1];
    const pz = f[V_POSITION + 2];
    // towards the camera
    let ex = this.#camera_position.x - px;
    let ey = this.#camera_position.y - py;
    let ez = this.#camera_position.z - pz;
    const eye_length = Math.hypot(ex, ey, ez) || 1;
    ex /= eye_length;
    ey /= eye_length;
    ez /= eye_length;

    // metals have no diffuse color, and tint their reflections instead
    let dr = r;
    let dg = g;
    let db = b;
    let sr = surface.specular[0];
    let sg = surface.specular[1];
    let sb = surface.specular[2];
    if (shading === "standard") {
      const m = surface.metalness;
      dr = r * (1 - m);
      dg = g * (1 - m);
      db = b * (1 - m);
      sr = 0.04 + (r - 0.04) * m;
      sg = 0.04 + (g - 0.04) * m;
      sb = 0.04 + (b - 0.04) * m;
    }

    const lights = this.#lights;
    // light arriving from everywhere
    let ir = lights.ambient[0];
    let ig = lights.ambient[1];
    let ib = lights.ambient[2];
    for (const light of lights.hemisphere) {
      const weight =
        0.5 * (nx * light.up.x + ny * light.up.y + nz * light.up.z) + 0.5;
      ir += light.ground.x + (light.sky.x - light.ground.x) * weight;
      ig += light.ground.y + (light.sky.y - light.ground.y) * weight;
      ib += light.ground.z + (light.sky.z - light.ground.z) * weight;
    }
    // reflected light
    let rr = 0;
    let rg = 0;
    let rb = 0;

    const direct = (
      lx: number,
      ly: number,
      lz: number,
      cr: number,
      cg: number,
      cb: number,
    ) => {
      const dot = nx * lx + ny * ly + nz * lz;
      let weight: number;
      if (shading === "toon") weight = dot * 0.5 + 0.5 < 0.7 ? 0.7 : 1;
      else weight = dot > 0 ? dot : 0;
      if (weight <= 0) return;
      ir += cr * weight;
      ig += cg * weight;
      ib += cb * weight;
      if (shading !== "phong" && shading !== "standard") return;
      const specular = this.#specular(
        surface,
        nx,
        ny,
        nz,
        lx,
        ly,
        lz,
        ex,
        ey,
        ez,
        dot,
      );
      if (specular <= 0) return;
      // Schlick's Fresnel: reflections get stronger at grazing angles
      let hx = lx + ex;
      let hy = ly + ey;
      let hz = lz + ez;
      const hl = Math.hypot(hx, hy, hz) || 1;
      hx /= hl;
      hy /= hl;
      hz /= hl;
      const fresnel = Math.pow(1 - saturate(ex * hx + ey * hy + ez * hz), 5);
      rr += cr * weight * specular * (sr + (1 - sr) * fresnel);
      rg += cg * weight * specular * (sg + (1 - sg) * fresnel);
      rb += cb * weight * specular * (sb + (1 - sb) * fresnel);
    };

    for (const light of lights.directional) {
      direct(
        light.direction.x,
        light.direction.y,
        light.direction.z,
        light.color.x,
        light.color.y,
        light.color.z,
      );
    }
    for (const light of lights.point) {
      let lx = light.position.x - px;
      let ly = light.position.y - py;
      let lz = light.position.z - pz;
      const distance = Math.hypot(lx, ly, lz) || 1;
      lx /= distance;
      ly /= distance;
      lz /= distance;
      const falloff = attenuation(distance, light.distance, light.decay);
      direct(
        lx,
        ly,
        lz,
        light.color.x * falloff,
        light.color.y * falloff,
        light.color.z * falloff,
      );
    }
    for (const light of lights.spot) {
      let lx = light.position.x - px;
      let ly = light.position.y - py;
      let lz = light.position.z - pz;
      const distance = Math.hypot(lx, ly, lz) || 1;
      lx /= distance;
      ly /= distance;
      lz /= distance;
      const cone = smoothstep(
        light.coneCos,
        light.penumbraCos,
        lx * light.direction.x +
          ly * light.direction.y +
          lz * light.direction.z,
      );
      if (cone <= 0) continue;
      const falloff = attenuation(distance, light.distance, light.decay) * cone;
      direct(
        lx,
        ly,
        lz,
        light.color.x * falloff,
        light.color.y * falloff,
        light.color.z * falloff,
      );
    }

    // Lambert: the diffuse color times the light, divided by π like three.js does
    r = dr * ir * RECIPROCAL_PI + rr + surface.emissive[0];
    g = dg * ig * RECIPROCAL_PI + rg + surface.emissive[1];
    b = db * ib * RECIPROCAL_PI + rb + surface.emissive[2];
    this.#finish(r, g, b, alpha, f, out, surface);
  }

  /** How much light a surface reflects towards the viewer (Blinn-Phong or GGX) */
  #specular(
    surface: Surface,
    nx: number,
    ny: number,
    nz: number,
    lx: number,
    ly: number,
    lz: number,
    ex: number,
    ey: number,
    ez: number,
    dot_nl: number,
  ): number {
    let hx = lx + ex;
    let hy = ly + ey;
    let hz = lz + ez;
    const hl = Math.hypot(hx, hy, hz) || 1;
    hx /= hl;
    hy /= hl;
    hz /= hl;
    const dot_nh = saturate(nx * hx + ny * hy + nz * hz);
    if (surface.shading === "phong") {
      const shininess = surface.shininess;
      // three.js: G = 1/4, D = (shininess / 2 + 1) / π · (N·H)^shininess
      return (
        0.25 *
        RECIPROCAL_PI *
        (shininess * 0.5 + 1) *
        Math.pow(dot_nh, shininess)
      );
    }
    // GGX, as in MeshStandardMaterial
    const roughness = Math.max(surface.roughness, 0.0525);
    const a2 = Math.pow(roughness, 4);
    const dot_nv = saturate(nx * ex + ny * ey + nz * ez);
    const dot_nl_clamped = saturate(dot_nl);
    const denominator = dot_nh * dot_nh * (a2 - 1) + 1;
    const distribution = (a2 * RECIPROCAL_PI) / (denominator * denominator);
    const gv = dot_nl_clamped * Math.sqrt(a2 + (1 - a2) * dot_nv * dot_nv);
    const gl =
      dot_nv * Math.sqrt(a2 + (1 - a2) * dot_nl_clamped * dot_nl_clamped);
    const visibility = 0.5 / Math.max(gv + gl, 1e-6);
    return distribution * visibility;
  }

  /** Applies fog and stores the result */
  #finish(
    r: number,
    g: number,
    b: number,
    alpha: number,
    f: Float32Array,
    out: Float32Array,
    surface: Surface,
  ) {
    const fog = this.#fog;
    if (fog && surface.fog) {
      const v = this.#view.elements;
      // the distance along the view direction
      const depth = -(
        v[2] * f[V_POSITION] +
        v[6] * f[V_POSITION + 1] +
        v[10] * f[V_POSITION + 2] +
        v[14]
      );
      const amount =
        fog.density > 0
          ? 1 - Math.exp(-fog.density * fog.density * depth * depth)
          : smoothstep(fog.near, fog.far, depth);
      r += (fog.color[0] - r) * amount;
      g += (fog.color[1] - g) * amount;
      b += (fog.color[2] - b) * amount;
    }
    out[0] = r;
    out[1] = g;
    out[2] = b;
    out[3] = surface.blend ? alpha : 1;
    if (!surface.blend && alpha < surface.alphaTest) out[3] = alpha;
  }

  /** Lines, and the edges of wireframe meshes, one pixel wide */
  #draw_lines(item: Item, surface: Surface, wireframe: boolean) {
    const object = item.object as any;
    const index = item.geometry.index;
    const vertex = (i: number) => (index ? index.getX(i) : i);
    const segments: [number, number][] = [];
    if (wireframe) {
      const end = item.end - ((item.end - item.start) % 3);
      for (let i = item.start; i < end; i += 3) {
        const a = vertex(i);
        const b = vertex(i + 1);
        const c = vertex(i + 2);
        segments.push([a, b], [b, c], [c, a]);
      }
    } else if (object.isLineSegments) {
      for (let i = item.start; i + 1 < item.end; i += 2)
        segments.push([vertex(i), vertex(i + 1)]);
    } else {
      for (let i = item.start; i + 1 < item.end; i++)
        segments.push([vertex(i), vertex(i + 1)]);
      if (object.isLineLoop && item.end - item.start > 2)
        segments.push([vertex(item.end - 1), vertex(item.start)]);
    }
    const lit = { ...surface, shading: "basic" as Shading };
    for (const [a, b] of segments) this.#line(a, b, lit);
  }

  #line(a: number, b: number, surface: Surface) {
    const p = this.#polygon;
    this.#load(p, 0, a);
    this.#load(p, 1, b);
    // cut the segment at the near plane
    const da = p[2] + p[3];
    const db = p[STRIDE + 2] + p[STRIDE + 3];
    if (da < 0 && db < 0) return;
    if (da < 0 || db < 0) {
      const t = da / (da - db);
      const target = da < 0 ? 0 : STRIDE;
      for (let k = 0; k < STRIDE; k++)
        p[target + k] = p[k] + (p[STRIDE + k] - p[k]) * t;
    }
    const width = this.width;
    const height = this.height;
    const iw0 = 1 / p[3];
    const iw1 = 1 / p[STRIDE + 3];
    const x0 = (p[0] * iw0 * 0.5 + 0.5) * width;
    const y0 = (0.5 - p[1] * iw0 * 0.5) * height;
    const x1 = (p[STRIDE] * iw1 * 0.5 + 0.5) * width;
    const y1 = (0.5 - p[STRIDE + 1] * iw1 * 0.5) * height;
    const z0 = p[2] * iw0;
    const z1 = p[STRIDE + 2] * iw1;
    const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)));
    if (!Number.isFinite(steps) || steps > 16384) return;
    const fragment = this.#fragment;
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps;
      const x = Math.floor(x0 + (x1 - x0) * t);
      const y = Math.floor(y0 + (y1 - y0) * t);
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const z = z0 + (z1 - z0) * t;
      if (z < -1 || z > 1) continue;
      const i = y * width + x;
      if (surface.depthTest && z > this.#depth[i]) continue;
      // perspective-correct position along the segment
      const w0 = (1 - t) * iw0;
      const w1 = t * iw1;
      const scale = 1 / (w0 + w1);
      for (let k = 0; k < VARYINGS; k++)
        fragment[k] = (p[4 + k] * w0 + p[STRIDE + 4 + k] * w1) * scale;
      this.#shade(surface, fragment, 1, this.#rgba);
      if (this.#rgba[3] < surface.alphaTest) continue;
      this.#write(i, this.#rgba, surface.blend);
      if (surface.depthWrite) this.#depth[i] = z;
    }
  }

  /** Points: squares of `material.size` pixels (smaller further away with `sizeAttenuation`) */
  #draw_points(item: Item, surface: Surface) {
    const material = item.material as any;
    const index = item.geometry.index;
    const width = this.width;
    const height = this.height;
    const clip = this.#clip;
    const fragment = this.#fragment;
    const unlit = { ...surface, shading: "basic" as Shading };
    for (let i = item.start; i < item.end; i++) {
      const v = index ? index.getX(i) : i;
      const w = clip[v * 4 + 3];
      if (w <= 0) continue;
      const z = clip[v * 4 + 2] / w;
      if (z < -1 || z > 1) continue;
      const cx = ((clip[v * 4] / w) * 0.5 + 0.5) * width;
      const cy = (0.5 - (clip[v * 4 + 1] / w) * 0.5) * height;
      const size = Math.max(
        1,
        material.sizeAttenuation === false
          ? material.size
          : (material.size * height * 0.5) / w,
      );
      fragment.set(this.#varyings.subarray(v * VARYINGS, (v + 1) * VARYINGS));
      this.#shade(unlit, fragment, 1, this.#rgba);
      const x_start = Math.max(0, Math.floor(cx - size / 2));
      const y_start = Math.max(0, Math.floor(cy - size / 2));
      const x_end = Math.min(width, Math.floor(cx - size / 2 + size));
      const y_end = Math.min(height, Math.floor(cy - size / 2 + size));
      for (let y = y_start; y < y_end; y++) {
        for (let x = x_start; x < x_end; x++) {
          const p = y * width + x;
          if (surface.depthTest && z > this.#depth[p]) continue;
          this.#write(p, this.#rgba, surface.blend);
          if (surface.depthWrite) this.#depth[p] = z;
        }
      }
    }
  }
}

/** three.js's light falloff over distance */
function attenuation(distance: number, cutoff: number, decay: number): number {
  let falloff = 1 / Math.max(Math.pow(distance, decay), 0.01);
  if (cutoff > 0) {
    const ratio = Math.pow(distance / cutoff, 4);
    falloff *= Math.pow(saturate(1 - ratio), 2);
  }
  return falloff;
}

function surface_wireframe(material: Material): boolean {
  return !!(material as any).wireframe;
}

/** Reads the settings this renderer uses from a material */
function read_surface(material: Material): Surface {
  const m = material as any;
  const color: Color | undefined = m.color;
  const emissive: Color | undefined = m.emissive;
  const emissive_intensity = m.emissiveIntensity ?? 1;
  const specular: Color | undefined = m.specular;
  const shading: Shading = m.isMeshNormalMaterial
    ? "normal"
    : m.isMeshMatcapMaterial
      ? "matcap"
      : m.isMeshToonMaterial
        ? "toon"
        : m.isMeshStandardMaterial
          ? "standard"
          : m.isMeshPhongMaterial
            ? "phong"
            : m.isMeshLambertMaterial
              ? "lambert"
              : "basic";
  return {
    shading,
    r: color?.r ?? 1,
    g: color?.g ?? 1,
    b: color?.b ?? 1,
    opacity: m.opacity ?? 1,
    emissive: emissive
      ? [
          emissive.r * emissive_intensity,
          emissive.g * emissive_intensity,
          emissive.b * emissive_intensity,
        ]
      : [0, 0, 0],
    map: sampler(m.map),
    matcap: sampler(m.matcap),
    vertexColors: !!m.vertexColors,
    flat: !!m.flatShading,
    side: m.side ?? FRONT_SIDE,
    blend: !!m.transparent,
    alphaTest: m.alphaTest ?? 0,
    depthTest: m.depthTest !== false,
    depthWrite: m.depthWrite !== false,
    fog: m.fog !== false,
    specular: specular
      ? [specular.r, specular.g, specular.b]
      : [0.067, 0.067, 0.067],
    shininess: Math.max(m.shininess ?? 30, 1e-4),
    roughness: m.roughness ?? 1,
    metalness: m.metalness ?? 0,
  };
}

/**
 * A sampler for a texture whose pixels are in memory: a `DataTexture`, or
 * any texture whose `image` has `data` (or `pixels`), `width` and `height`.
 * Textures loaded from image files in a browser have no pixels here, so
 * they are ignored; use `createTexture()` with `loadImage()` instead.
 */
function sampler(texture: Texture | null | undefined): Sampler | null {
  if (!texture) return null;
  const image = texture.image as
    | {
        data?: ArrayLike<number>;
        pixels?: ArrayLike<number>;
        width?: number;
        height?: number;
      }
    | undefined;
  const data = image?.data ?? image?.pixels;
  if (!data || !image?.width || !image?.height) return null;
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  return {
    data,
    scale: data instanceof Float32Array ? 1 : 255,
    width: image.width,
    height: image.height,
    srgb: texture.colorSpace === "srgb",
    flipY: texture.flipY,
    nearest: texture.magFilter === NEAREST_FILTER,
    wrapS: texture.wrapS,
    wrapT: texture.wrapT,
    matrix: texture.matrix.elements,
  };
}

function wrap(value: number, mode: number): number {
  if (mode === REPEAT_WRAPPING) return value - Math.floor(value);
  if (mode === MIRRORED_REPEAT_WRAPPING) {
    const period = value - 2 * Math.floor(value / 2);
    return period > 1 ? 2 - period : period;
  }
  return saturate(value);
}

/** Reads a texture at (u, v): linear color and alpha */
function sample(
  texture: Sampler,
  u: number,
  v: number,
  out: Float32Array,
): Float32Array {
  const m = texture.matrix;
  const tu = wrap(m[0] * u + m[3] * v + m[6], texture.wrapS);
  const tv = wrap(m[1] * u + m[4] * v + m[7], texture.wrapT);
  const { width, height, data, scale } = texture;
  // with flipY, the first row of the image is the top (v = 1)
  const fx = tu * width - 0.5;
  const fy = (texture.flipY ? 1 - tv : tv) * height - 0.5;
  const read = (x: number, y: number, k: number) => {
    const cx = x < 0 ? 0 : x >= width ? width - 1 : x;
    const cy = y < 0 ? 0 : y >= height ? height - 1 : y;
    return data[(cy * width + cx) * 4 + k] / scale;
  };
  for (let k = 0; k < 4; k++) {
    let value: number;
    if (texture.nearest) value = read(Math.round(fx), Math.round(fy), k);
    else {
      const x = Math.floor(fx);
      const y = Math.floor(fy);
      const tx = fx - x;
      const ty = fy - y;
      const top = read(x, y, k) * (1 - tx) + read(x + 1, y, k) * tx;
      const bottom = read(x, y + 1, k) * (1 - tx) + read(x + 1, y + 1, k) * tx;
      value = top * (1 - ty) + bottom * ty;
    }
    out[k] =
      k < 3 && texture.srgb
        ? FROM_SRGB[Math.round(saturate(value) * 255)]
        : value;
  }
  return out;
}
