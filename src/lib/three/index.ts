/**
 * 3D in the terminal with [three.js](https://threejs.org). This is optional:
 * only apps that install `three` (and `@types/three` for TypeScript) use it.
 *
 * Terminals have no WebGL, so {@link SoftwareRenderer} draws three.js
 * scenes on the CPU. The `ThreeView` component shows a scene and keeps it
 * animated, with real pixels in terminals that support graphics and half
 * blocks elsewhere.
 *
 * ```svelte
 * <ThreeView {scene} {camera} onframe={(delta) => (cube.rotation.y += delta)} />
 * ```
 *
 * For speed, a view can render fewer pixels and scale them up with a CPU
 * port of AMD FidelityFX Super Resolution 1 ({@link fsrUpscale}), and
 * generate every other frame from motion vectors ({@link generateFrame}).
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
} from "./renderer.js";
export {
  fsrUpscale,
  easuUpscale,
  rcasSharpen,
  type FsrOptions,
} from "./fsr.js";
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
