/**
 * Reading a three.js scene for drawing: its lights, fog, the objects to
 * draw in order, and their materials. `SoftwareRenderer` and `GpuRenderer`
 * share this, so they draw the same things.
 */
import {
  Frustum,
  Sphere,
  Vector3,
  type BufferGeometry,
  type Camera,
  type Color,
  type Material,
  type Matrix4,
  type Object3D,
  type Scene,
  type Texture,
} from "three";

// texture and material settings, as numbers so this file doesn't need more
// three.js imports
export const REPEAT_WRAPPING = 1000;
export const MIRRORED_REPEAT_WRAPPING = 1002;
export const NEAREST_FILTER = 1003;
export const FRONT_SIDE = 0;
export const BACK_SIDE = 1;
export const DOUBLE_SIDE = 2;

/** Lights in world space, gathered once per frame */
export interface Lights {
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

/** The scene's fog: linear between `near` and `far`, or exponential with `density` */
export interface Fog {
  color: [number, number, number];
  near: number;
  far: number;
  density: number;
}

export type Shading =
  "basic" | "lambert" | "phong" | "standard" | "toon" | "normal" | "matcap";

/** A material's settings, read once per draw */
export interface Surface {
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
export interface Sampler {
  /** The texture itself, to tell textures apart */
  texture: Texture;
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
export interface Item {
  object: Object3D;
  geometry: BufferGeometry;
  material: Material;
  start: number;
  end: number;
  z: number;
}

/** Gathers the scene's visible lights, in world space */
export function gatherLights(scene: Scene): Lights {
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
        up: new Vector3().setFromMatrixPosition(object.matrixWorld).normalize(),
      });
    } else if (object.isDirectionalLight || object.isSpotLight) {
      // a target that isn't in the scene is never updated by it
      if (!object.target.parent) object.target.updateMatrixWorld();
      const position = new Vector3().setFromMatrixPosition(object.matrixWorld);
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
  return lights;
}

/** The scene's fog, or null without any */
export function gatherFog(scene: Scene): Fog | null {
  const fog = scene.fog as any;
  if (!fog) return null;
  return {
    color: [fog.color.r, fog.color.g, fog.color.b],
    near: fog.isFog ? fog.near : 0,
    far: fog.isFog ? fog.far : 0,
    density: fog.isFogExp2 ? fog.density : 0,
  };
}

const _vector = new Vector3();
const _sphere = new Sphere();
const _frustum = new Frustum();

/**
 * The things to draw, in the order three.js draws them: opaque ones front
 * to back, then transparent ones back to front. Objects outside the view
 * are left out.
 */
export function gatherItems(
  scene: Scene,
  camera: Camera,
  view_projection: Matrix4,
): Item[] {
  _frustum.setFromProjectionMatrix(view_projection);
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
      if (!_frustum.intersectsSphere(_sphere)) return;
    }

    _vector
      .setFromMatrixPosition(object.matrixWorld)
      .applyMatrix4(view_projection);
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

/** Whether a mesh's material draws only its edges */
export function isWireframe(material: Material): boolean {
  return !!(material as any).wireframe;
}

/** Reads the settings the renderers use from a material */
export function readSurface(material: Material): Surface {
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
    map: readSampler(m.map),
    matcap: readSampler(m.matcap),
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
export function readSampler(
  texture: Texture | null | undefined,
): Sampler | null {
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
    texture,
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
