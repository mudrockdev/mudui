// FSR 3 from start to finish: draws a frame with a GpuRenderer, upscales it
// with FSR 3, makes the frame before it with FSR 3's frame generation, and
// brings the frames back to the CPU. Everything stays on the GPU in between.

import type { Camera, PerspectiveCamera, Scene } from "three";
import type { RgbaImage } from "../../renderer/image.js";
import {
  GpuError,
  type Gpu,
  type GpuBuffer,
  type GpuFormat,
  type GpuImage,
  type GpuProgram,
} from "../../gpu/vulkan.js";
import type { GpuRenderer } from "../gpu-renderer.js";
import { Fsr3FrameInterpolation } from "./frame-interpolation.js";
import { Fsr3OpticalFlow } from "./optical-flow.js";
import { tiles } from "./shared.js";
import {
  ALPHA_JOIN_PROGRAM,
  ALPHA_SPLIT_PROGRAM,
  FINISH_PROGRAM,
  FRAME_INTERPOLATION_PASSES,
  OPTICAL_FLOW_PASSES,
  UPSCALER_PASSES,
} from "./spirv.js";
import { Fsr3Upscaler, jitterOffset } from "./upscaler.js";

/** How to draw one frame with {@link Fsr3.render} */
export interface Fsr3Options {
  /** The size to render at, at most the output size. Smaller sizes are upscaled. */
  renderWidth: number;
  renderHeight: number;
  /** RCAS sharpening in stops: 0 is the sharpest, 2 barely sharpens */
  sharpness: number;
  /** Also make the frame halfway between the last frame and this one */
  frameGeneration: boolean;
  /** Milliseconds since the last frame */
  deltaTime: number;
  /**
   * Forget earlier frames, after a cut or a jump, or when frames were drawn
   * without FSR 3 in between (default `false`)
   */
  reset?: boolean;
}

/** What {@link Fsr3.render} made */
export interface Fsr3Frame {
  /** The new frame, at the output size */
  frame: RgbaImage;
  /**
   * The frame halfway between the last frame and this one, to show first.
   * `null` without frame generation, and on the first frame after a reset.
   */
  between: RgbaImage | null;
}

/** Formats FSR 3's shaders write pixel by pixel */
const STORED_FORMATS: GpuFormat[] = [
  "r8",
  "r8ui",
  "rg8",
  "rgba8",
  "r16f",
  "rg16f",
  "rgba16f",
  "rg16i",
  "r32ui",
  "r32f",
  "rgba32f",
];

/**
 * Upscaling and frame generation with AMD FidelityFX Super Resolution 3,
 * for a {@link GpuRenderer} and frames shown at one size. `ThreeView` uses
 * it by itself; this is for drawing frames yourself. It keeps earlier
 * frames, so use one per view, and make a new one when the size changes.
 * Check {@link Fsr3.unsupported} first: FSR 3 needs a hardware GPU with
 * Vulkan 1.2 and subgroup operations.
 *
 * ```ts
 * const renderer = GpuRenderer.open();
 * if (Fsr3.unsupported(renderer) === null) {
 *   const fsr3 = new Fsr3(renderer, 640, 400);
 *   const { frame, between } = fsr3.render(scene, camera, {
 *     renderWidth: 320,
 *     renderHeight: 200,
 *     sharpness: 0.2,
 *     frameGeneration: true,
 *     deltaTime: 33,
 *   });
 *   // show `between` first (when it isn't null), then `frame`
 * }
 * ```
 */
export class Fsr3 {
  /** The renderer it draws with */
  readonly renderer: GpuRenderer;
  /** The size frames are shown at, in pixels */
  readonly width: number;
  readonly height: number;
  #gpu: Gpu;
  #upscaler: Fsr3Upscaler | null = null;
  #optical_flow: Fsr3OpticalFlow | null = null;
  #interpolation: Fsr3FrameInterpolation | null = null;
  /** Output-size images, made the first time they are needed */
  #images = new Map<string, GpuImage>();
  #finish: GpuProgram | null = null;
  #downloads: GpuBuffer[] = [];
  /** Whether the last frame was upscaled, and had a frame generated before it */
  #upscaled_last = false;
  #generated_last = false;
  #jitter_index = 0;
  #destroyed = false;

  /**
   * Why FSR 3 can't run on the renderer's GPU, or `null` when it can.
   * Software drivers like llvmpipe are left out: they could run it, but far
   * too slowly to help.
   */
  static unsupported(renderer: GpuRenderer): string | null {
    const gpu = renderer.gpu;
    if (gpu.kind === "software") {
      return `${gpu.name} is a software driver, and FSR 3 needs a hardware GPU to be worth it`;
    }
    const capabilities = new Set<string>();
    const programs = [
      ...Object.values(UPSCALER_PASSES),
      ...Object.values(OPTICAL_FLOW_PASSES),
      ...Object.values(FRAME_INTERPOLATION_PASSES),
      FINISH_PROGRAM,
      ALPHA_SPLIT_PROGRAM,
      ALPHA_JOIN_PROGRAM,
    ];
    for (const program of programs) {
      for (const capability of program.capabilities)
        capabilities.add(capability);
    }
    const reason = gpu.unsupported([...capabilities]);
    if (reason) return reason;
    const missing = STORED_FORMATS.filter((format) => !gpu.canStore(format));
    if (missing.length > 0) {
      return `${gpu.name} can't write ${missing.join(", ")} images in shaders, which FSR 3 needs`;
    }
    return null;
  }

  /**
   * Whether FSR 3 can draw with this camera. It needs the field of view of
   * a `PerspectiveCamera` to understand depth.
   */
  static canUse(camera: Camera): camera is PerspectiveCamera {
    return (camera as PerspectiveCamera).isPerspectiveCamera === true;
  }

  /**
   * Gets FSR 3 ready for frames drawn by `renderer` and shown at
   * `width`×`height`. Its images are made when the first frame needs them.
   */
  constructor(renderer: GpuRenderer, width: number, height: number) {
    this.renderer = renderer;
    this.#gpu = renderer.gpu;
    this.width = width;
    this.height = height;
  }

  /**
   * Draws the scene and runs FSR 3 on it. The renderer gets resized to the
   * render size.
   */
  render(
    scene: Scene,
    camera: PerspectiveCamera,
    options: Fsr3Options,
  ): Fsr3Frame {
    if (this.#destroyed) throw new GpuError("This Fsr3 was destroyed");
    const { width, height } = this;
    const render_width = Math.min(
      width,
      Math.max(1, Math.round(options.renderWidth)),
    );
    const render_height = Math.min(
      height,
      Math.max(1, Math.round(options.renderHeight)),
    );
    const upscale = render_width < width || render_height < height;
    const generate = options.frameGeneration;

    const renderer = this.renderer;
    const upscaler = upscale ? this.#make_upscaler() : null;
    renderer.setSize(render_width, render_height);
    const jitter: [number, number] = upscale
      ? jitterOffset(this.#jitter_index++, render_width, width)
      : [0, 0];
    renderer.jitter = jitter;
    let images;
    try {
      images = renderer.renderOnGpu(scene, camera);
    } finally {
      renderer.jitter = [0, 0];
    }

    const fov_y =
      2 *
      Math.atan(Math.tan((camera.fov * Math.PI) / 360) / (camera.zoom || 1));
    const camera_settings = {
      near: camera.near,
      far: camera.far,
      fovY: fov_y,
      deltaTime: options.deltaTime,
    };
    // everything is made before recording starts: making an image runs GPU work of its own
    const finished = upscale ? this.#image("finished", "rgba8") : images.color;
    const upscaled = upscale ? this.#image("upscaled", "rgba16f") : null;
    const interpolation = generate ? this.#make_frame_generation() : null;
    if (interpolation && !upscale) interpolation.makePreparedImages();
    const generated_image = generate ? this.#image("generated", "rgba8") : null;
    const frame_download = this.#download(0);
    const between_download = this.#download(1);
    let generated = false;

    this.#gpu.submit((commands) => {
      if (upscaler && upscaled) {
        upscaler.record(
          commands,
          {
            color: images.color,
            depth: images.depth,
            motion: images.motion,
            renderWidth: render_width,
            renderHeight: render_height,
            jitter,
            ...camera_settings,
            reset: options.reset || !this.#upscaled_last,
            sharpness: options.sharpness,
          },
          upscaled,
        );
        commands.compute(
          this.#finish!,
          {
            upscaled,
            rendered: images.color,
            finished,
            finish_settings: Float32Array.of(
              jitter[0] / render_width,
              jitter[1] / render_height,
              0,
              0,
            ),
          },
          tiles(width, height),
        );
        commands.barrier();
      }
      if (interpolation && generated_image) {
        const reset = options.reset || !this.#generated_last;
        this.#optical_flow!.record(commands, finished, reset);
        const prepared = upscaler
          ? upscaler.prepared
          : interpolation.prepare(commands, {
              depth: images.depth,
              motion: images.motion,
              renderWidth: render_width,
              renderHeight: render_height,
            });
        generated = interpolation.record(
          commands,
          {
            ...prepared,
            current: finished,
            opticalFlow: this.#optical_flow!.result,
            renderWidth: render_width,
            renderHeight: render_height,
            ...camera_settings,
            reset,
          },
          generated_image,
        );
        if (generated) {
          commands.copyImageToBuffer(generated_image, between_download);
        }
      }
      commands.copyImageToBuffer(finished, frame_download);
    });
    this.#upscaled_last = upscale;
    this.#generated_last = generate;

    const image = (buffer: GpuBuffer): RgbaImage => ({
      width,
      height,
      pixels: buffer.bytes.slice(0, width * height * 4),
    });
    return {
      frame: image(frame_download),
      between: generated ? image(between_download) : null,
    };
  }

  #make_upscaler(): Fsr3Upscaler {
    if (!this.#upscaler) {
      this.#upscaler = new Fsr3Upscaler(this.#gpu, this.width, this.height);
      this.#finish = this.#gpu.createProgram(FINISH_PROGRAM, "FSR 3 (finish)");
    }
    return this.#upscaler;
  }

  #make_frame_generation(): Fsr3FrameInterpolation {
    this.#optical_flow ??= new Fsr3OpticalFlow(
      this.#gpu,
      this.width,
      this.height,
    );
    this.#interpolation ??= new Fsr3FrameInterpolation(
      this.#gpu,
      this.width,
      this.height,
    );
    return this.#interpolation;
  }

  /** An output-size image, made the first time it is needed */
  #image(name: string, format: GpuFormat): GpuImage {
    let image = this.#images.get(name);
    if (!image) {
      image = this.#gpu.createImage({
        width: this.width,
        height: this.height,
        format,
      });
      this.#images.set(name, image);
    }
    return image;
  }

  /** A buffer to bring a frame back to the CPU in */
  #download(index: number): GpuBuffer {
    this.#downloads[index] ??= this.#gpu.createBuffer(
      this.width * this.height * 4,
      "download",
    );
    return this.#downloads[index];
  }

  /** Frees everything FSR 3 made; the GPU itself stays open */
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#upscaler?.destroy();
    this.#optical_flow?.destroy();
    this.#interpolation?.destroy();
    for (const image of this.#images.values()) this.#gpu.destroy(image);
    if (this.#finish) this.#gpu.destroy(this.#finish);
    for (const buffer of this.#downloads) buffer.destroy();
  }
}
