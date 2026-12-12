/**
 * 3D in the terminal with [three.js](https://threejs.org). This is optional:
 * only apps that install `three` (and `@types/three` for TypeScript) use it.
 *
 * Terminals have no WebGL, so mudui draws three.js scenes itself: on the
 * GPU through Vulkan with {@link GpuRenderer}, or on the CPU with
 * {@link SoftwareRenderer}. The `ThreeView` component picks one, shows the
 * scene and keeps it animated, with real pixels in terminals that support
 * graphics and half blocks elsewhere.
 *
 * ```svelte
 * <ThreeView {scene} {camera} onframe={(delta) => (cube.rotation.y += delta)} />
 * ```
 *
 * For speed, a view can render fewer pixels and scale them up with AMD
 * FidelityFX Super Resolution. On GPUs that can run it, that is FSR 3
 * ({@link Fsr3}), which combines the frames it has seen into a sharper
 * picture and can generate every other frame. Everywhere else it is FSR 1:
 * AMD's shaders on the GPU through Vulkan ({@link GpuFsr}), or a port that
 * runs on the CPU ({@link fsrUpscale}), with mudui's own frame generation
 * from motion vectors ({@link generateFrame}).
 *
 * @module mudui/three
 */
import { DataTexture, LinearFilter, SRGBColorSpace } from "three";
import type { RgbaImage } from "../renderer/image.js";

export { default as ThreeView } from "./ThreeView.svelte";
export {
  SoftwareRenderer,
  type RenderedFrame,
  type RenderInfo,
  type SceneRenderer,
} from "./renderer.js";
export { GpuRenderer } from "./gpu-renderer.js";
export { Fsr3, type Fsr3Frame, type Fsr3Options } from "./fsr3/fsr3.js";
export {
  fsrUpscale,
  easuUpscale,
  rcasSharpen,
  type FsrOptions,
} from "./fsr.js";
export { GpuFsr } from "./fsr-gpu.js";
export { GpuError } from "../gpu/vulkan.js";
export { generateFrame } from "./frame-generation.js";
export type { ThreeViewStats, Upscaler } from "./types.js";

/**
 * A three.js texture made from pixels, for `material.map`. In a terminal,
 * three.js can't load image files itself (that needs a browser), so load
 * them with `loadImage()` first:
 *
 * ```ts
 * const map = createTexture(await loadImage("assets/crate.png"));
 * const material = new THREE.MeshStandardMaterial({ map });
 * ```
 */
export function createTexture(image: RgbaImage): DataTexture {
  const texture = new DataTexture(image.pixels, image.width, image.height);
  texture.colorSpace = SRGBColorSpace;
  // the first row of the pixels is the top of the image
  texture.flipY = true;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
