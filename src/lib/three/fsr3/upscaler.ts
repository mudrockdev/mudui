// AMD FidelityFX Super Resolution 3's upscaler, run on the GPU through
// Vulkan. The shaders are AMD's, unchanged (shaders/ffx/). This file does
// what AMD's C++ host code does (ffx_fsr3upscaler.cpp in the FidelityFX SDK
// 1.1.4): it makes the images the passes share, fills in their constants
// and runs the passes in order.
//
// FSR 3 is by Advanced Micro Devices, Inc., under the MIT license:
//
// Copyright (C) 2024 Advanced Micro Devices, Inc.
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included
// in all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
// OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
// MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
// NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
// DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
// OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
// USE OR OTHER DEALINGS IN THE SOFTWARE.

import type {
  Gpu,
  GpuCommands,
  GpuFormat,
  GpuImage,
  GpuProgram,
  GpuResource,
} from "../../gpu/vulkan.js";
import {
  float_bits,
  pack_half2,
  programs,
  spd_setup,
  tiles,
  type Programs,
} from "./shared.js";
import type { PreparedDepthAndMotion } from "./frame-interpolation.js";
import { UPSCALER_PASSES } from "./spirv.js";

/** What FSR 3 upscales: one frame drawn at the render size, on the GPU */
export interface UpscalerInput {
  /** rgba8 sRGB colors, read as linear through an sRGB view */
  color: GpuImage;
  /** Depth from 0 (near) to 1 (far) */
  depth: GpuImage;
  /** rg32f: how far each pixel moved since the last frame, in pixels, without the jitter */
  motion: GpuImage;
  /** The part of the images that was drawn into, in pixels */
  renderWidth: number;
  renderHeight: number;
  /** How far the frame was shifted, in pixels (see {@link jitterOffset}) */
  jitter: [number, number];
  /** The camera's near and far planes and its vertical field of view in radians */
  near: number;
  far: number;
  fovY: number;
  /** Milliseconds since the last frame */
  deltaTime: number;
  /** Forget earlier frames, after a cut or a jump */
  reset: boolean;
  /** RCAS sharpening in stops: 0 is the sharpest, 2 barely sharpens */
  sharpness: number;
}

/**
 * How far to shift frame `index`, in pixels, so frames cover the pixels'
 * insides evenly: AMD's Halton sequence, which repeats after more frames
 * the more the image is scaled up.
 */
export function jitterOffset(
  index: number,
  renderWidth: number,
  outputWidth: number,
): [number, number] {
  const phases = jitterPhaseCount(renderWidth, outputWidth);
  const i = (index % phases) + 1;
  return [halton(i, 2) - 0.5, halton(i, 3) - 0.5];
}

function jitterPhaseCount(renderWidth: number, outputWidth: number): number {
  return Math.max(1, Math.trunc(8 * (outputWidth / renderWidth) ** 2));
}

function halton(index: number, base: number): number {
  let f = 1;
  let result = 0;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base;
    result += f * (i % base);
  }
  return result;
}

// Byte offsets in the cbFSR3UPSCALER uniform block (std140, no gaps)
const CB_SIZE = 160;

/** The images the upscaler keeps between frames, or needs within one */
interface UpscalerImages {
  accumulation: [GpuImage, GpuImage];
  luma: [GpuImage, GpuImage];
  /** Farthest depth, then luma instability: never needed at the same time */
  intermediate: GpuImage;
  shadingChange: GpuImage;
  newLocks: GpuImage;
  upscaled: [GpuImage, GpuImage];
  spdMips: GpuImage;
  farthestDepthMip1: GpuImage;
  lumaHistory: [GpuImage, GpuImage];
  spdAtomic: GpuImage;
  dilatedReactiveMasks: GpuImage;
  defaultReactivity: GpuImage;
  defaultExposure: GpuImage;
  frameInfo: GpuImage;
  dilatedDepth: GpuImage;
  dilatedMotion: GpuImage;
  reconstructedPreviousDepth: GpuImage;
}

/**
 * FSR 3's upscaler for one output size. It keeps the frames it has seen,
 * so use one per view, and feed it every frame in order.
 */
export class Fsr3Upscaler {
  readonly gpu: Gpu;
  readonly width: number;
  readonly height: number;
  #passes: Programs<typeof UPSCALER_PASSES>;
  #images: UpscalerImages;
  #constants = new ArrayBuffer(CB_SIZE);
  #first = true;
  /** Counts frames; its parity picks which of each image pair is current */
  #frame = 0;
  #frame_index = 0;
  #jitter: [number, number] = [0, 0];
  #render_size: [number, number] = [0, 0];
  #jitter_phase_count = 0;
  #destroyed = false;

  /**
   * Makes the upscaler's images for frames shown at `width`×`height`. Frames
   * can be rendered at that size or smaller. Throws when the GPU can't run
   * FSR 3 (see {@link Gpu.unsupported}).
   */
  constructor(gpu: Gpu, width: number, height: number) {
    this.gpu = gpu;
    this.width = width;
    this.height = height;
    this.#passes = programs(gpu, UPSCALER_PASSES, "FSR 3's upscaler");
    const half_width = Math.max(1, Math.floor(width / 2));
    const half_height = Math.max(1, Math.floor(height / 2));
    const made: GpuImage[] = [];
    const image = (
      format: GpuFormat,
      w = width,
      h = height,
      mips: number | "all" = 1,
    ) => {
      const created = gpu.createImage({ width: w, height: h, format, mips });
      made.push(created);
      return created;
    };
    try {
      this.#images = {
        accumulation: [image("r8"), image("r8")],
        luma: [image("r16f"), image("r16f")],
        intermediate: image("r16f"),
        shadingChange: image("r8", half_width, half_height),
        newLocks: image("r8"),
        upscaled: [image("rgba16f"), image("rgba16f")],
        spdMips: image("rg16f", half_width, half_height, "all"),
        farthestDepthMip1: image("r16f", half_width, half_height),
        lumaHistory: [image("rgba16f"), image("rgba16f")],
        spdAtomic: image("r32ui", 1, 1),
        dilatedReactiveMasks: image("rgba8"),
        defaultReactivity: image("r8", 1, 1),
        defaultExposure: image("rg32f", 1, 1),
        frameInfo: image("rgba32f", 1, 1),
        dilatedDepth: image("r32f"),
        dilatedMotion: image("rg16f"),
        reconstructedPreviousDepth: image("r32ui"),
      };
    } catch (error) {
      for (const created of made) gpu.destroy(created);
      this.#passes.destroy();
      throw error;
    }
  }

  /**
   * Records the upscaling of one frame into `output`, an rgba16f image of
   * the output size, which gets linear colors.
   */
  record(commands: GpuCommands, input: UpscalerInput, output: GpuImage): void {
    const images = this.#images;
    const odd = (this.#frame & 1) === 1;
    const pick = <T>(pair: [T, T], second: boolean) => pair[second ? 1 : 0];
    const reset = input.reset || this.#first;

    if (this.#first) {
      // New GPU images hold whatever was in their memory before. The default
      // exposure and reactive mask are never written, and FSR 3 expects them
      // to be 0 (no reactivity, exposure from the constants), as AMD's SDK
      // creates them. Leftovers there made it throw away its history.
      const cleared = [
        ...images.accumulation,
        ...images.luma,
        images.defaultExposure,
        images.defaultReactivity,
      ];
      for (const image of cleared) commands.clearImage(image, [0, 0, 0, 0]);
    }
    // which image of each pair is read, and which written, this frame
    const accumulation_read = pick(images.accumulation, odd);
    const accumulation_write = pick(images.accumulation, !odd);
    const upscaled_read = pick(images.upscaled, odd);
    const upscaled_write = pick(images.upscaled, !odd);
    const history_read = pick(images.lumaHistory, odd);
    const history_write = pick(images.lumaHistory, !odd);
    const luma_current = pick(images.luma, odd);
    const luma_previous = pick(images.luma, !odd);
    this.#first = false;

    const constants = this.#write_constants(input, reset);
    if (reset) {
      commands.clearImage(accumulation_read, [0, 0, 0, 0]);
      commands.clearImage(images.frameInfo, [-1, 1, 0, 0]);
    }
    // reconstructed depth is stored as float bits, and found with atomic min
    commands.clearImage(images.reconstructedPreviousDepth, [
      float_bits(1),
      float_bits(1),
      float_bits(1),
      float_bits(1),
    ]);
    commands.clearImage(images.spdAtomic, [0, 0, 0, 0]);
    // SPD reads levels it hasn't written yet, so they must not hold old values
    commands.clearImage(images.spdMips, [0, 0, 0, 0]);
    commands.barrier();

    const resources: Record<string, GpuResource> = {
      r_input_color_jittered: { image: input.color, srgb: true },
      r_input_depth: input.depth,
      r_input_motion_vectors: input.motion,
      r_input_exposure: images.defaultExposure,
      r_reactive_mask: images.defaultReactivity,
      r_transparency_and_composition_mask: images.defaultReactivity,
      r_frame_info: images.frameInfo,
      rw_frame_info: images.frameInfo,
      r_dilated_depth: images.dilatedDepth,
      rw_dilated_depth: images.dilatedDepth,
      r_dilated_motion_vectors: images.dilatedMotion,
      rw_dilated_motion_vectors: images.dilatedMotion,
      r_reconstructed_previous_nearest_depth: images.reconstructedPreviousDepth,
      rw_reconstructed_previous_nearest_depth:
        images.reconstructedPreviousDepth,
      r_accumulation: accumulation_read,
      rw_accumulation: accumulation_write,
      r_internal_upscaled_color: upscaled_read,
      rw_internal_upscaled_color: upscaled_write,
      r_rcas_input: upscaled_write,
      r_luma_history: history_read,
      rw_luma_history: history_write,
      r_current_luma: luma_current,
      rw_current_luma: luma_current,
      r_previous_luma: luma_previous,
      r_farthest_depth: images.intermediate,
      rw_farthest_depth: images.intermediate,
      r_luma_instability: images.intermediate,
      rw_luma_instability: images.intermediate,
      r_farthest_depth_mip1: images.farthestDepthMip1,
      rw_farthest_depth_mip1: images.farthestDepthMip1,
      r_shading_change: images.shadingChange,
      rw_shading_change: images.shadingChange,
      r_new_locks: images.newLocks,
      rw_new_locks: images.newLocks,
      r_dilated_reactive_masks: images.dilatedReactiveMasks,
      rw_dilated_reactive_masks: images.dilatedReactiveMasks,
      r_spd_mips: images.spdMips,
      rw_spd_global_atomic: images.spdAtomic,
      rw_upscaled_output: output,
      cbFSR3UPSCALER: constants,
      cbSPD: this.#spd_constants(input),
      cbRCAS: rcas_constants(input.sharpness),
    };
    for (let mip = 0; mip <= 5; mip++) {
      resources[`rw_spd_mip${mip}`] = {
        image: images.spdMips,
        mip: Math.min(mip, images.spdMips.mips - 1),
      };
    }

    const source = tiles(input.renderWidth, input.renderHeight);
    const destination = tiles(this.width, this.height);
    const spd = spd_setup(input.renderWidth, input.renderHeight).groups;
    const half = tiles(
      Math.trunc(input.renderWidth * 0.5),
      Math.trunc(input.renderHeight * 0.5),
    );
    const passes = this.#passes;
    const steps: [GpuProgram, [number, number]][] = [
      [passes.prepareInputs, source],
      [passes.lumaPyramid, spd],
      [passes.shadingChangePyramid, spd],
      [passes.shadingChange, half],
      [passes.prepareReactivity, source],
      [passes.lumaInstability, source],
      [passes.accumulate, destination],
      [passes.rcas, tiles(this.width, this.height, 16)],
    ];
    for (const [program, size] of steps) {
      commands.compute(program, resources, size);
      commands.barrier();
    }
    this.#frame = (this.#frame + 1) % 16;
  }

  /**
   * The depth and motion the last {@link record} prepared, which frame
   * generation reads too
   */
  get prepared(): PreparedDepthAndMotion {
    const images = this.#images;
    return {
      dilatedDepth: images.dilatedDepth,
      dilatedMotion: images.dilatedMotion,
      reconstructedPreviousDepth: images.reconstructedPreviousDepth,
    };
  }

  /** Fills in cbFSR3UPSCALER, like ffx_fsr3upscaler.cpp's dispatch does */
  #write_constants(input: UpscalerInput, reset: boolean): ArrayBuffer {
    const ints = new Int32Array(this.#constants);
    const floats = new Float32Array(this.#constants);
    const { renderWidth, renderHeight } = input;

    // previous frame's values come first in each pair
    floats.set(this.#jitter, 18);
    this.#jitter = [...input.jitter];
    floats.set(this.#jitter, 16);
    ints.set(this.#render_size, 2);
    this.#render_size = [renderWidth, renderHeight];
    ints.set(this.#render_size, 0);
    ints.set([this.width, this.height], 4);
    ints.set([this.width, this.height], 6);
    ints.set([this.width, this.height], 8);
    ints.set([this.width, this.height], 10);

    // device depth to view depth, for depth from 0 (near) to 1 (far)
    const near = Math.min(input.near, input.far);
    const far = Math.max(input.near, input.far);
    const q = far / (near - far);
    const aspect = renderWidth / renderHeight;
    const cot_half_fov = 1 / Math.tan(input.fovY / 2);
    floats.set(
      [-q, q * near, 1 / (cot_half_fov / aspect), 1 / cot_half_fov],
      12,
    );
    // motion is current minus previous, in pixels; FSR wants the way back, in UV
    floats.set([-1 / renderWidth, -1 / renderHeight], 20);
    floats.set([renderWidth / this.width, renderHeight / this.height], 22);
    floats.set([0, 0], 24);
    const horizontal_fov = 2 * Math.atan(Math.tan(input.fovY / 2) * aspect);
    floats[26] = Math.tan(horizontal_fov / 2);

    const phases = jitterPhaseCount(renderWidth, this.width);
    if (reset || this.#jitter_phase_count === 0) {
      this.#jitter_phase_count = phases;
    } else if (phases > this.#jitter_phase_count) {
      this.#jitter_phase_count++;
    } else if (phases < this.#jitter_phase_count) {
      this.#jitter_phase_count--;
    }
    floats[27] = this.#jitter_phase_count;
    floats[28] = Math.min(1, Math.max(0, input.deltaTime / 1000));
    floats[29] = 1; // pre-exposure doesn't change
    floats[30] = 1; // view space units to meters
    this.#frame_index = reset ? 0 : this.#frame_index + 1;
    floats[31] = this.#frame_index;
    floats[32] = 1; // velocity factor
    floats[33] = 1; // reactiveness scale
    floats[34] = 1; // shading change scale
    floats[35] = 1 / 3; // accumulation added per frame
    floats[36] = -1 / 3; // least accumulation where something was uncovered
    return this.#constants.slice(0);
  }

  #spd_constants(input: UpscalerInput): Uint32Array {
    const { renderWidth, renderHeight } = input;
    const { mips, workGroups } = spd_setup(renderWidth, renderHeight);
    // mips, work groups, work group offset (2), render size (2)
    return Uint32Array.of(
      mips,
      workGroups,
      0,
      0,
      renderWidth,
      renderHeight,
      0,
      0,
    );
  }

  /** Frees the images; the GPU itself stays open */
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    for (const value of Object.values(this.#images)) {
      for (const image of Array.isArray(value) ? value : [value]) {
        this.gpu.destroy(image);
      }
    }
    this.#passes.destroy();
  }
}

/** cbRCAS, like FsrRcasCon() in ffx_fsr1.h */
function rcas_constants(sharpness: number): Uint32Array {
  const linear = 2 ** -sharpness;
  return Uint32Array.of(float_bits(linear), pack_half2(linear, linear), 0, 0);
}
