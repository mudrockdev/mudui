/**
 * A renderer for three.js scenes that draws on the GPU through Vulkan. It
 * reads scenes the same way as {@link SoftwareRenderer} and shades them with
 * the same formulas (see `shaders/three/`), so frames look the same, just
 * made much faster. Like the software renderer, it also returns each pixel's
 * depth and motion, for frame generation.
 */
import {
  Color,
  Matrix3,
  Matrix4,
  Vector3,
  type BufferAttribute,
  type BufferGeometry,
  type Camera,
  type InterleavedBufferAttribute,
  type Object3D,
  type PointsMaterial,
  type Scene,
  type Texture,
} from "three";
import {
  GpuError,
  sharedGpu,
  sharedGpuError,
  type Gpu,
  type GpuBuffer,
  type GpuFramebuffer,
  type GpuGraphicsPipeline,
  type GpuImage,
  type GpuLayout,
  type GpuRenderPass,
} from "../gpu/vulkan.js";
import type { RenderedFrame, RenderInfo, SceneRenderer } from "./renderer.js";
import {
  MIRRORED_REPEAT_WRAPPING,
  REPEAT_WRAPPING,
  gatherFog,
  gatherItems,
  gatherLights,
  isInstancedMesh,
  isLineLoop,
  isLineSegments,
  isMesh,
  isPoints,
  isWireframe,
  readSurface,
  type Item,
  type Sampler,
  type Shading,
  type Surface,
} from "./scene.js";
import { SCENE_FRAGMENT_SPIRV, SCENE_VERTEX_SPIRV } from "./scene-spirv.js";

type Attribute = BufferAttribute | InterleavedBufferAttribute;

// These match shaders/three/common.glsl
const VERTEX_FLOATS = 12;
/** A Draw struct, in 32-bit words */
const DRAW_WORDS = 88;
const DRAW_CLIP = 0;
const DRAW_PREVIOUS_CLIP = 16;
const DRAW_WORLD = 32;
const DRAW_NORMAL = 48;
const DRAW_COLOR = 64;
const DRAW_EMISSIVE = 68;
const DRAW_SPECULAR = 72;
const DRAW_EXTRA = 76;
const DRAW_GEOMETRY = 80;
const DRAW_MATERIAL = 84;
/** Where the jitter is in the frame data, in vec4s */
const FRAME_JITTER = 10;
/** Where lights start in the frame data, in vec4s */
const FRAME_LIGHTS = 11;
const NO_INDEX = 0xffffffff;
const NO_TEXTURE = 0xffffffff;

const KIND_TRIANGLES = 0;
const KIND_LINES = 1;
const KIND_POINTS = 2;
type Kind = typeof KIND_TRIANGLES | typeof KIND_LINES | typeof KIND_POINTS;

const SHADINGS: Record<Shading, number> = {
  basic: 0,
  lambert: 1,
  phong: 2,
  standard: 3,
  toon: 4,
  normal: 5,
  matcap: 6,
};

const FLAG_VERTEX_COLORS = 1;
const FLAG_FLAT = 2;
const FLAG_HAS_NORMALS = 4;
const FLAG_FOG = 8;
const FLAG_BLEND = 16;
const FLAG_MIRRORED = 32;
const FLAG_POINT_ATTENUATION = 64;
const SIDE_SHIFT = 8;

const TEXTURE_SRGB = 1;
const TEXTURE_FLIP_Y = 2;
const TEXTURE_NEAREST = 4;
const TEXTURE_WRAP_U_SHIFT = 4;
const TEXTURE_WRAP_V_SHIFT = 6;

/** The images a frame draws into: color, depth (as a float) and motion */
const TARGETS = ["rgba8", "r32f", "rg32f"] as const;

/**
 * Cached geometry and textures are thrown away and uploaded again when
 * they take this many times more room than one frame needs.
 */
const CACHE_SLACK = 4;
/** ...but not while the cache is smaller than this, in bytes */
const CACHE_MINIMUM = 16 << 20;

const _world = new Matrix4();
const _previous_world = new Matrix4();
const _instance = new Matrix4();
const _clip = new Matrix4();
const _normal = new Matrix3();
const _position = new Vector3();

/**
 * A GPU upload buffer that grows when it fills up, keeping what's in it.
 * The renderer waits for every frame, so the CPU can write it whenever.
 */
class GrowingBuffer {
  buffer: GpuBuffer;
  /** Bytes in use */
  used = 0;
  #gpu: Gpu;

  constructor(gpu: Gpu, size: number) {
    this.#gpu = gpu;
    this.buffer = gpu.createBuffer(size, "upload");
  }

  /** Makes room for `bytes` more bytes, 4-byte aligned, and returns where they go */
  reserve(bytes: number): number {
    const offset = this.used;
    const needed = offset + Math.ceil(bytes / 4) * 4;
    if (needed > this.buffer.size) {
      const bigger = this.#gpu.createBuffer(
        Math.max(needed, this.buffer.size * 2),
        "upload",
      );
      bigger.bytes.set(this.buffer.bytes.subarray(0, this.used));
      this.buffer.destroy();
      this.buffer = bigger;
    }
    this.used = needed;
    return offset;
  }

  /** Copies `data` in, and returns its offset in bytes */
  write(data: Float32Array | Uint32Array): number {
    const offset = this.reserve(data.byteLength);
    this.buffer.bytes.set(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      offset,
    );
    return offset;
  }

  floats(offset: number, count: number): Float32Array {
    const bytes = this.buffer.bytes;
    return new Float32Array(bytes.buffer, bytes.byteOffset + offset, count);
  }

  words(offset: number, count: number): Uint32Array {
    const bytes = this.buffer.bytes;
    return new Uint32Array(bytes.buffer, bytes.byteOffset + offset, count);
  }

  destroy(): void {
    this.buffer.destroy();
  }
}

/** Something uploaded once and reused while `key` stays the same */
interface Cached {
  /** Offset in the buffer, in 32-bit words */
  offset: number;
  key: string;
  generation: number;
}

/** How a draw call's pipeline is set up */
interface PipelineKey {
  kind: Kind;
  blend: boolean;
  depthTest: boolean;
  depthWrite: boolean;
}

function attribute_version(attribute: Attribute | undefined | null): string {
  if (!attribute) return "-";
  const interleaved = attribute as InterleavedBufferAttribute;
  return interleaved.isInterleavedBufferAttribute
    ? `${interleaved.data.uuid}.${interleaved.data.version}.${interleaved.offset}`
    : `${(attribute as BufferAttribute).id}.${(attribute as BufferAttribute).version}`;
}

function wrap_code(mode: number): number {
  if (mode === REPEAT_WRAPPING) return 1;
  if (mode === MIRRORED_REPEAT_WRAPPING) return 2;
  return 0;
}

/** Linear to an sRGB byte, as SoftwareRenderer rounds it */
function srgb_byte(linear: number): number {
  if (!(linear > 0)) return 0;
  if (linear >= 1) return 255;
  const s =
    linear <= 0.0031308
      ? linear * 12.92
      : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/**
 * A frame {@link GpuRenderer.renderOnGpu} left on the GPU
 *
 * @internal
 */
export interface GpuSceneImages {
  /** The device the images are on */
  gpu: Gpu;
  width: number;
  height: number;
  /** sRGB colors and alpha, as rgba8. Read them as sRGB to get linear colors. */
  color: GpuImage;
  /** The depth buffer: 0 at the near plane, 1 at the far plane and where nothing was drawn */
  depth: GpuImage;
  /** How far each pixel moved since the last frame, in pixels, as rg32f, leaving out the jitter */
  motion: GpuImage;
}

/**
 * Draws three.js scenes on the GPU through Vulkan. It has the same API as
 * {@link SoftwareRenderer}, draws the same things the same way, and is
 * many times faster. Open one with {@link GpuRenderer.open}, which throws
 * when there is no usable GPU:
 *
 * ```ts
 * let renderer: SceneRenderer;
 * try {
 *   renderer = GpuRenderer.open();
 * } catch {
 *   renderer = new SoftwareRenderer();
 * }
 * ```
 *
 * Textures are stored with 8 bits per channel, so float textures lose
 * values above 1.
 */
export class GpuRenderer implements SceneRenderer {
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
  /**
   * How far to shift the frames, in pixels: x to the right and y down
   * (default `[0, 0]`). Temporal upscalers like FSR 3 shift each frame a
   * little differently and combine them into a sharper picture. The motion
   * vectors leave the shift out.
   */
  jitter: [number, number] = [0, 0];

  #gpu: Gpu;
  #layout: GpuLayout;
  #pass: GpuRenderPass;
  #pipelines = new Map<string, GpuGraphicsPipeline>();
  #framebuffer: GpuFramebuffer | null = null;
  /** Where the GPU copies the finished images */
  #downloads: GpuBuffer[] = [];

  #frame_data: GrowingBuffer;
  #draw_data: GrowingBuffer;
  #vertices: GrowingBuffer;
  #words: GrowingBuffer;
  #generation = 0;
  #vertex_cache = new WeakMap<BufferGeometry, Cached>();
  #index_cache = new WeakMap<object, Map<string, Cached>>();
  #texture_cache = new WeakMap<Texture, Cached>();
  /** Bytes of cached data the last frame used */
  #live_bytes = 0;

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
  #disposed = false;

  private constructor(gpu: Gpu) {
    if (!gpu.independentBlend) {
      throw new GpuError(
        `${gpu.name} can't blend images differently (no independentBlend), which drawing transparent objects needs`,
      );
    }
    this.#gpu = gpu;
    this.#layout = gpu.createLayout({
      buffers: 4,
      constantsSize: 4,
      stages: "graphics",
    });
    this.#pass = gpu.createRenderPass([...TARGETS], true);
    this.#frame_data = new GrowingBuffer(gpu, 64 << 10);
    this.#draw_data = new GrowingBuffer(gpu, 256 << 10);
    this.#vertices = new GrowingBuffer(gpu, 1 << 20);
    this.#words = new GrowingBuffer(gpu, 1 << 20);
  }

  /**
   * Gets a renderer ready on the process's GPU. Throws a {@link GpuError}
   * that says why when there is no GPU, or `MUDUI_GPU=off` is set.
   */
  static open(width = 1, height = 1): GpuRenderer {
    const gpu = sharedGpu();
    if (!gpu) throw sharedGpuError() ?? new GpuError("There is no GPU");
    const renderer = new GpuRenderer(gpu);
    renderer.setSize(width, height);
    return renderer;
  }

  /**
   * The GPU it draws with
   *
   * @internal
   */
  get gpu(): Gpu {
    return this.#gpu;
  }

  /** The name of the GPU it draws with */
  get deviceName(): string {
    return this.#gpu.name;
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
    const output = this.#buffers[this.#current];
    this.#render(scene, camera, output);
    this.info.time = performance.now() - started;
    return {
      width: this.width,
      height: this.height,
      pixels: output.pixels,
      depth: output.depth,
      motion: output.motion,
    };
  }

  /**
   * Draws the scene and leaves the frame on the GPU, for GPU effects like
   * FSR 3 to read without copying it to the CPU and back. The images stay
   * valid until the next frame is drawn.
   *
   * @internal
   */
  renderOnGpu(scene: Scene, camera: Camera): GpuSceneImages {
    const started = performance.now();
    this.#render(scene, camera, null);
    this.info.time = performance.now() - started;
    const [color, , motion, depth] = this.#framebuffer!.images;
    return {
      gpu: this.#gpu,
      width: this.width,
      height: this.height,
      color,
      depth,
      motion,
    };
  }

  /** Draws the scene, and copies the frame into `output` when there is one */
  #render(
    scene: Scene,
    camera: Camera,
    output: {
      pixels: Uint8Array;
      depth: Float32Array;
      motion: Float32Array;
    } | null,
  ): void {
    if (this.#disposed) throw new GpuError("This GpuRenderer was disposed");
    this.#fit_targets();

    if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    if (camera.parent === null && camera.matrixWorldAutoUpdate)
      camera.updateMatrixWorld();
    this.#view_projection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    const previous_view_projection =
      this.#previous_view_projection ?? this.#view_projection;

    this.#start_caches();
    const items = gatherItems(scene, camera, this.#view_projection);
    const textures = new Map<Texture, { sampler: Sampler; index: number }>();
    const draws: { key: PipelineKey; count: number }[] = [];
    const records: number[][] = [];
    let triangles = 0;
    for (const item of items) {
      const surface = readSurface(item.material);
      const object = item.object;
      const kind: Kind =
        isMesh(object) && !isWireframe(item.material)
          ? KIND_TRIANGLES
          : isPoints(object)
            ? KIND_POINTS
            : KIND_LINES;
      const geometry = this.#geometry(item, kind);
      if (geometry.count === 0) continue;
      const texture_index = (sampler: Sampler | null) => {
        if (!sampler) return NO_TEXTURE;
        let entry = textures.get(sampler.texture);
        if (!entry) {
          entry = { sampler, index: textures.size };
          textures.set(sampler.texture, entry);
        }
        return entry.index;
      };
      const map = texture_index(surface.map);
      const matcap = texture_index(surface.matcap);
      const key: PipelineKey = {
        kind,
        blend: surface.blend,
        depthTest: surface.depthTest,
        depthWrite: surface.depthWrite,
      };
      const previous = this.#previous_worlds.get(object) ?? object.matrixWorld;
      const instanced = isInstancedMesh(object) ? object : null;
      const instances = instanced ? instanced.count : 1;
      for (let instance = 0; instance < instances; instance++) {
        _world.copy(object.matrixWorld);
        _previous_world.copy(previous);
        if (instanced) {
          instanced.getMatrixAt(instance, _instance);
          _world.multiply(_instance);
          _previous_world.multiply(_instance);
        }
        records.push(
          this.#draw_record(
            item,
            surface,
            kind,
            geometry,
            map,
            matcap,
            previous_view_projection,
          ),
        );
        draws.push({ key, count: geometry.count });
        if (kind === KIND_TRIANGLES) triangles += geometry.count / 3;
      }
    }
    for (const { sampler } of textures.values()) this.#texture(sampler);

    this.#write_frame(scene, camera, [...textures.values()]);
    this.#write_draws(records);
    this.#finish_caches();
    this.#draw(scene, draws, output);

    // remember where everything was, for the next frame's motion
    for (const item of items) {
      const remembered = this.#previous_worlds.get(item.object);
      if (remembered) remembered.copy(item.object.matrixWorld);
      else
        this.#previous_worlds.set(item.object, item.object.matrixWorld.clone());
    }
    this.#previous_view_projection ??= new Matrix4();
    this.#previous_view_projection.copy(this.#view_projection);

    this.info.objects = new Set(items.map((item) => item.object)).size;
    this.info.triangles = triangles;
  }

  /** Makes the images and download buffers when the size changed */
  #fit_targets(): void {
    const framebuffer = this.#framebuffer;
    if (
      framebuffer &&
      framebuffer.width === this.width &&
      framebuffer.height === this.height
    )
      return;
    if (framebuffer) this.#gpu.destroy(framebuffer);
    for (const buffer of this.#downloads) buffer.destroy();
    this.#framebuffer = this.#gpu.createFramebuffer(
      this.#pass,
      this.width,
      this.height,
    );
    this.#downloads = this.#framebuffer.images
      .slice(0, TARGETS.length)
      .map((image) => this.#gpu.createBuffer(image.byteLength, "download"));
  }

  // -------------------------------------------------------------------------
  // Cached geometry and textures

  #start_caches(): void {
    const used = this.#vertices.used + this.#words.used;
    if (used > CACHE_MINIMUM && used > this.#live_bytes * CACHE_SLACK) {
      // most of it is from objects no longer drawn: start over
      this.#generation++;
      this.#vertices.used = 0;
      this.#words.used = 0;
    }
    this.#live_bytes = 0;
  }

  #finish_caches(): void {
    this.#gpu.bind(this.#layout, [
      this.#frame_data.buffer,
      this.#draw_data.buffer,
      this.#vertices.buffer,
      this.#words.buffer,
    ]);
  }

  #cached(entry: Cached | undefined, key: string): number | null {
    if (entry && entry.key === key && entry.generation === this.#generation)
      return entry.offset;
    return null;
  }

  /**
   * Uploads what an item draws, unless it's there already: its vertices,
   * and the vertex numbers to draw. Returns where they are, and how many
   * vertices the draw call has.
   */
  #geometry(
    item: Item,
    kind: Kind,
  ): { vertices: number; index: number; first: number; count: number } {
    const geometry = item.geometry;
    const attributes = geometry.attributes;
    const position = attributes.position as Attribute;
    const normal = attributes.normal as Attribute | undefined;
    const uv = attributes.uv as Attribute | undefined;
    const color = attributes.color as Attribute | undefined;
    const vertex_key = [position, normal, uv, color]
      .map(attribute_version)
      .join("|");
    const count = position.count;
    this.#live_bytes += count * VERTEX_FLOATS * 4;
    let vertices = this.#cached(this.#vertex_cache.get(geometry), vertex_key);
    if (vertices === null) {
      const offset = this.#vertices.reserve(count * VERTEX_FLOATS * 4);
      fill_vertices(
        this.#vertices.floats(offset, count * VERTEX_FLOATS),
        position,
        normal,
        uv,
        color,
      );
      vertices = offset / 4 / VERTEX_FLOATS;
      this.#vertex_cache.set(geometry, {
        offset: vertices,
        key: vertex_key,
        generation: this.#generation,
      });
    }

    const index = geometry.index;
    if (kind === KIND_LINES) {
      const object = item.object;
      const mode = isMesh(object)
        ? "wireframe"
        : isLineSegments(object)
          ? "segments"
          : isLineLoop(object)
            ? "loop"
            : "strip";
      const key = `${mode}:${item.start}:${item.end}:${attribute_version(index)}`;
      const lines = this.#index_block(geometry, key, () =>
        line_indices(mode, item.start, item.end, (i) =>
          index ? index.getX(i) : i,
        ),
      );
      return { vertices, index: lines.offset, first: 0, count: lines.count };
    }

    const index_offset = index
      ? this.#index_block(index, attribute_version(index), () => {
          const words = new Uint32Array(index.count);
          for (let i = 0; i < index.count; i++) words[i] = index.getX(i);
          return words;
        }).offset
      : NO_INDEX;
    if (kind === KIND_POINTS) {
      return {
        vertices,
        index: index_offset,
        first: item.start,
        count: (item.end - item.start) * 6,
      };
    }
    const end = item.end - ((item.end - item.start) % 3);
    return {
      vertices,
      index: index_offset,
      first: item.start,
      count: end - item.start,
    };
  }

  /** Vertex numbers in the words buffer, uploaded once per `key` */
  #index_block(
    owner: object,
    key: string,
    make: () => Uint32Array,
  ): { offset: number; count: number } {
    let blocks = this.#index_cache.get(owner);
    if (!blocks) this.#index_cache.set(owner, (blocks = new Map()));
    const entry = blocks.get(key);
    const cached = this.#cached(entry, key);
    if (cached !== null) {
      const count = (entry as Cached & { count: number }).count;
      this.#live_bytes += count * 4;
      return { offset: cached, count };
    }
    const words = make();
    const offset = this.#words.write(words) / 4;
    blocks.set(key, {
      offset,
      key,
      generation: this.#generation,
      count: words.length,
    } as Cached & { count: number });
    this.#live_bytes += words.byteLength;
    return { offset, count: words.length };
  }

  /** Uploads a texture's pixels, unless they're there already */
  #texture(sampler: Sampler): number {
    const { texture, width, height, data, scale } = sampler;
    const key = `${texture.version}:${width}x${height}`;
    this.#live_bytes += width * height * 4;
    const cached = this.#cached(this.#texture_cache.get(texture), key);
    if (cached !== null) return cached;
    const offset = this.#words.reserve(width * height * 4);
    const bytes = this.#words.buffer.bytes.subarray(
      offset,
      offset + width * height * 4,
    );
    if (
      scale === 255 &&
      ArrayBuffer.isView(data) &&
      data.length >= bytes.length
    ) {
      bytes.set((data as Uint8Array).subarray(0, bytes.length));
    } else {
      for (let i = 0; i < bytes.length; i++) {
        const value = (data[i] ?? 0) / scale;
        bytes[i] = value <= 0 ? 0 : value >= 1 ? 255 : Math.round(value * 255);
      }
    }
    this.#texture_cache.set(texture, {
      offset: offset / 4,
      key,
      generation: this.#generation,
    });
    return offset / 4;
  }

  // -------------------------------------------------------------------------
  // Frame and draw data

  #draw_record(
    item: Item,
    surface: Surface,
    kind: Kind,
    geometry: { vertices: number; index: number; first: number },
    map: number,
    matcap: number,
    previous_view_projection: Matrix4,
  ): number[] {
    const record = new Array<number>(DRAW_WORDS).fill(0);
    const put = (offset: number, values: ArrayLike<number>) => {
      for (let i = 0; i < values.length; i++) record[offset + i] = values[i];
    };
    _clip.multiplyMatrices(this.#view_projection, _world);
    put(DRAW_CLIP, _clip.elements);
    _clip.multiplyMatrices(previous_view_projection, _previous_world);
    put(DRAW_PREVIOUS_CLIP, _clip.elements);
    put(DRAW_WORLD, _world.elements);
    const n = _normal.getNormalMatrix(_world).elements;
    put(DRAW_NORMAL, [
      n[0],
      n[1],
      n[2],
      0,
      n[3],
      n[4],
      n[5],
      0,
      n[6],
      n[7],
      n[8],
      0,
      0,
      0,
      0,
      1,
    ]);
    put(DRAW_COLOR, [surface.r, surface.g, surface.b, surface.opacity]);
    put(DRAW_EMISSIVE, [...surface.emissive, surface.alphaTest]);
    put(DRAW_SPECULAR, [...surface.specular, surface.shininess]);
    // only a PointsMaterial has `size` and `sizeAttenuation`; on other
    // materials they are undefined
    const material = item.material as Partial<PointsMaterial>;
    put(DRAW_EXTRA, [
      surface.roughness,
      surface.metalness,
      material.size ?? 1,
      0,
    ]);

    let flags = surface.side << SIDE_SHIFT;
    if (surface.vertexColors) flags |= FLAG_VERTEX_COLORS;
    if (surface.flat) flags |= FLAG_FLAT;
    if (item.geometry.attributes.normal) flags |= FLAG_HAS_NORMALS;
    if (surface.fog) flags |= FLAG_FOG;
    if (surface.blend) flags |= FLAG_BLEND;
    if (_world.determinant() < 0) flags |= FLAG_MIRRORED;
    if (material.sizeAttenuation !== false) flags |= FLAG_POINT_ATTENUATION;
    // these are bit patterns: they're written as uint32s, not floats
    put(DRAW_GEOMETRY, [
      geometry.vertices,
      geometry.index,
      kind,
      geometry.first,
    ]);
    put(DRAW_MATERIAL, [SHADINGS[surface.shading], flags, map, matcap]);
    return record;
  }

  #write_draws(records: number[][]): void {
    const floats = new Float32Array(Math.max(1, records.length) * DRAW_WORDS);
    const words = new Uint32Array(floats.buffer);
    records.forEach((record, i) => {
      const base = i * DRAW_WORDS;
      for (let k = 0; k < DRAW_GEOMETRY; k++) floats[base + k] = record[k];
      for (let k = DRAW_GEOMETRY; k < DRAW_WORDS; k++)
        words[base + k] = record[k];
    });
    this.#draw_data.used = 0;
    this.#draw_data.write(floats);
  }

  #write_frame(
    scene: Scene,
    camera: Camera,
    textures: { sampler: Sampler; index: number }[],
  ): void {
    const lights = gatherLights(scene);
    const fog = gatherFog(scene);
    const light_vec4s =
      lights.hemisphere.length * 3 +
      lights.directional.length * 2 +
      lights.point.length * 2 +
      lights.spot.length * 4;
    const texture_start = FRAME_LIGHTS + light_vec4s;
    const floats = new Float32Array((texture_start + textures.length * 3) * 4);
    const words = new Uint32Array(floats.buffer);

    floats.set(camera.matrixWorldInverse.elements, 0);
    _position.setFromMatrixPosition(camera.matrixWorld);
    floats.set([_position.x, _position.y, _position.z], 4 * 4);
    floats.set(lights.ambient, 5 * 4);
    if (fog) {
      floats.set([...fog.color, fog.density > 0 ? 2 : 1], 6 * 4);
      floats.set([fog.near, fog.far, fog.density], 7 * 4);
    }
    words.set(
      [
        lights.hemisphere.length,
        lights.directional.length,
        lights.point.length,
        lights.spot.length,
      ],
      8 * 4,
    );
    floats[9 * 4] = this.width;
    floats[9 * 4 + 1] = this.height;
    words[9 * 4 + 2] = FRAME_LIGHTS;
    words[9 * 4 + 3] = texture_start;
    floats[FRAME_JITTER * 4] = this.jitter[0];
    floats[FRAME_JITTER * 4 + 1] = this.jitter[1];

    let at = FRAME_LIGHTS * 4;
    const vec4 = (x: number, y: number, z: number, w = 0) => {
      floats.set([x, y, z, w], at);
      at += 4;
    };
    for (const light of lights.hemisphere) {
      vec4(light.sky.x, light.sky.y, light.sky.z);
      vec4(light.ground.x, light.ground.y, light.ground.z);
      vec4(light.up.x, light.up.y, light.up.z);
    }
    for (const light of lights.directional) {
      vec4(light.direction.x, light.direction.y, light.direction.z);
      vec4(light.color.x, light.color.y, light.color.z);
    }
    for (const light of lights.point) {
      const { position, color } = light;
      vec4(position.x, position.y, position.z, light.distance);
      vec4(color.x, color.y, color.z, light.decay);
    }
    for (const light of lights.spot) {
      const { position, direction, color } = light;
      vec4(position.x, position.y, position.z, light.distance);
      vec4(direction.x, direction.y, direction.z, light.coneCos);
      vec4(color.x, color.y, color.z, light.decay);
      vec4(light.penumbraCos, 0, 0);
    }

    for (const { sampler, index } of textures) {
      const base = (texture_start + index * 3) * 4;
      const offset = this.#texture_cache.get(sampler.texture)!.offset;
      let flags =
        (wrap_code(sampler.wrapS) << TEXTURE_WRAP_U_SHIFT) |
        (wrap_code(sampler.wrapT) << TEXTURE_WRAP_V_SHIFT);
      if (sampler.srgb) flags |= TEXTURE_SRGB;
      if (sampler.flipY) flags |= TEXTURE_FLIP_Y;
      if (sampler.nearest) flags |= TEXTURE_NEAREST;
      words.set([offset, sampler.width, sampler.height, flags], base);
      const m = sampler.matrix;
      floats.set([m[0], m[3], m[6], 0], base + 4);
      floats.set([m[1], m[4], m[7], 0], base + 8);
    }

    this.#frame_data.used = 0;
    this.#frame_data.write(floats);
  }

  // -------------------------------------------------------------------------
  // Drawing

  #pipeline(key: PipelineKey): GpuGraphicsPipeline {
    const name = `${key.kind}:${key.blend}:${key.depthTest}:${key.depthWrite}`;
    let pipeline = this.#pipelines.get(name);
    if (pipeline) return pipeline;
    const blend = key.blend
      ? {
          color: ["source-alpha", "one-minus-source-alpha"] as const,
          alpha: ["one", "one-minus-source-alpha"] as const,
        }
      : undefined;
    pipeline = this.#gpu.createGraphicsPipeline(this.#pass, this.#layout, {
      vertex: SCENE_VERTEX,
      fragment: SCENE_FRAGMENT,
      topology: key.kind === KIND_LINES ? "lines" : "triangles",
      depthCompare: !key.depthTest
        ? "always"
        : key.kind === KIND_TRIANGLES
          ? "less"
          : "less-or-equal",
      depthWrite: key.depthWrite,
      colors: [
        {
          write: true,
          blend: blend && {
            color: [...blend.color],
            alpha: [...blend.alpha],
          },
        },
        // depth and motion only where the depth buffer is written, and
        // motion only for triangles, like SoftwareRenderer
        { write: key.depthWrite },
        { write: key.depthWrite && key.kind === KIND_TRIANGLES },
      ],
    });
    this.#pipelines.set(name, pipeline);
    return pipeline;
  }

  #draw(
    scene: Scene,
    draws: { key: PipelineKey; count: number }[],
    output: {
      pixels: Uint8Array;
      depth: Float32Array;
      motion: Float32Array;
    } | null,
  ): void {
    const framebuffer = this.#framebuffer!;
    const background = scene.background as Color | null;
    const has_background = !!background?.isColor;
    const color = has_background ? background! : this.clearColor;
    const alpha = has_background
      ? 1
      : Math.min(1, Math.max(0, this.clearAlpha));
    const clear: [number, number, number, number] = [
      srgb_byte(color.r) / 255,
      srgb_byte(color.g) / 255,
      srgb_byte(color.b) / 255,
      Math.round(alpha * 255) / 255,
    ];
    const pipelines = draws.map(({ key }) => this.#pipeline(key));
    const draw_index = new Uint32Array(1);

    this.#gpu.submit((commands) => {
      commands.beginRenderPass(framebuffer, [
        clear,
        [Infinity, 0, 0, 0],
        [0, 0, 0, 0],
        1,
      ]);
      let current: GpuGraphicsPipeline | null = null;
      draws.forEach(({ count }, i) => {
        if (pipelines[i] !== current) {
          current = pipelines[i];
          commands.setPipeline(current);
        }
        draw_index[0] = i;
        commands.pushConstants(this.#layout, draw_index);
        commands.draw(count);
      });
      commands.endRenderPass();
      if (!output) return;
      framebuffer.images
        .slice(0, TARGETS.length)
        .forEach((image, i) =>
          commands.copyImageToBuffer(image, this.#downloads[i]),
        );
    });
    if (!output) return;

    const [pixels, depth, motion] = this.#downloads;
    output.pixels.set(pixels.bytes.subarray(0, output.pixels.length));
    output.depth.set(
      new Float32Array(
        depth.bytes.buffer,
        depth.bytes.byteOffset,
        output.depth.length,
      ),
    );
    output.motion.set(
      new Float32Array(
        motion.bytes.buffer,
        motion.bytes.byteOffset,
        output.motion.length,
      ),
    );
  }

  /** Frees the GPU memory this renderer uses. The GPU itself stays open for others. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const gpu = this.#gpu;
    for (const pipeline of this.#pipelines.values()) gpu.destroy(pipeline);
    this.#pipelines.clear();
    if (this.#framebuffer) gpu.destroy(this.#framebuffer);
    for (const buffer of this.#downloads) buffer.destroy();
    gpu.destroy(this.#pass);
    gpu.destroy(this.#layout);
    this.#frame_data.destroy();
    this.#draw_data.destroy();
    this.#vertices.destroy();
    this.#words.destroy();
    this.#buffers = [];
  }
}

const SCENE_VERTEX = Uint8Array.fromBase64(SCENE_VERTEX_SPIRV);
const SCENE_FRAGMENT = Uint8Array.fromBase64(SCENE_FRAGMENT_SPIRV);

/** Writes vertices as the shaders read them: position, normal, uv, color */
function fill_vertices(
  out: Float32Array,
  position: Attribute,
  normal: Attribute | undefined,
  uv: Attribute | undefined,
  color: Attribute | undefined,
): void {
  const color_size = color?.itemSize ?? 0;
  for (let i = 0, o = 0; i < position.count; i++, o += VERTEX_FLOATS) {
    out[o] = position.getX(i);
    out[o + 1] = position.getY(i);
    out[o + 2] = position.getZ(i);
    if (normal) {
      out[o + 3] = normal.getX(i);
      out[o + 4] = normal.getY(i);
      out[o + 5] = normal.getZ(i);
    } else out[o + 3] = out[o + 4] = out[o + 5] = 0;
    if (uv) {
      out[o + 6] = uv.getX(i);
      out[o + 7] = uv.getY(i);
    } else out[o + 6] = out[o + 7] = 0;
    if (color) {
      out[o + 8] = color.getX(i);
      out[o + 9] = color.getY(i);
      out[o + 10] = color.getZ(i);
      out[o + 11] = color_size === 4 ? color.getW(i) : 1;
    } else out[o + 8] = out[o + 9] = out[o + 10] = out[o + 11] = 1;
  }
}

/** The vertex pairs that lines (or the edges of a wireframe mesh) draw */
function line_indices(
  mode: "wireframe" | "segments" | "loop" | "strip",
  start: number,
  end: number,
  vertex: (i: number) => number,
): Uint32Array {
  const pairs: number[] = [];
  if (mode === "wireframe") {
    const last = end - ((end - start) % 3);
    for (let i = start; i < last; i += 3) {
      const a = vertex(i);
      const b = vertex(i + 1);
      const c = vertex(i + 2);
      pairs.push(a, b, b, c, c, a);
    }
  } else if (mode === "segments") {
    for (let i = start; i + 1 < end; i += 2)
      pairs.push(vertex(i), vertex(i + 1));
  } else {
    for (let i = start; i + 1 < end; i++) pairs.push(vertex(i), vertex(i + 1));
    if (mode === "loop" && end - start > 2)
      pairs.push(vertex(end - 1), vertex(start));
  }
  return new Uint32Array(pairs);
}
