// AMD FidelityFX optical flow, run on the GPU through Vulkan: it finds how
// the shown picture moved between two frames, which FSR 3's frame
// generation uses for what motion vectors miss (shadows, reflections,
// things the renderer doesn't track). The shaders are AMD's, unchanged
// (shaders/ffx/). This file does what AMD's C++ host code does
// (ffx_opticalflow.cpp in the FidelityFX SDK 1.1.4).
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
  GpuResource,
} from "../../gpu/vulkan.js";
import { programs, spd_setup, type Programs } from "./shared.js";
import { OPTICAL_FLOW_PASSES } from "./spirv.js";

/** The levels of the image pyramid optical flow searches, from coarse to fine */
const LEVELS = 7;
/** Each motion vector covers a square of this many pixels */
export const OPTICAL_FLOW_BLOCK_SIZE = 8;
/** Scene change detection keeps 3×3 histograms of 256 bins each */
const HISTOGRAM_BINS = 256;
const HISTOGRAMS_PER_SIDE = 3;
const HISTOGRAM_SHIFTS = 3;
// Byte size of the cbOF uniform block
const CB_SIZE = 32;

/** What optical flow finds, for frame generation to read */
export interface OpticalFlowResult {
  /** rg16i: one motion vector for each 8×8 block, in pixels */
  vectors: GpuImage;
  /** r32ui, 3×1: whether the scene changed too much to interpolate */
  sceneChange: GpuImage;
}

/**
 * AMD's optical flow for frames of one size. It keeps the last frame it
 * saw, so feed it every shown frame in order.
 */
export class Fsr3OpticalFlow {
  readonly gpu: Gpu;
  readonly width: number;
  readonly height: number;
  /** Where {@link record} leaves its results */
  readonly result: OpticalFlowResult;
  #passes: Programs<typeof OPTICAL_FLOW_PASSES>;
  /** The frame's brightness at each level, for this frame and the last */
  #luma: [GpuImage[], GpuImage[]];
  /** Motion found at each level, in two sets the levels take turns with */
  #flow: [GpuImage[], GpuImage[]];
  #histogram: GpuImage;
  #previous_histogram: GpuImage;
  #histogram_temporary: GpuImage;
  #constants = new ArrayBuffer(CB_SIZE);
  #first = true;
  #frame = 0;
  #frame_index = 0;
  #destroyed = false;

  /** Makes the images for frames of `width`×`height` pixels */
  constructor(gpu: Gpu, width: number, height: number) {
    this.gpu = gpu;
    this.width = width;
    this.height = height;
    this.#passes = programs(gpu, OPTICAL_FLOW_PASSES, "optical flow");
    const made: GpuImage[] = [];
    const image = (format: GpuFormat, w: number, h: number) => {
      const created = gpu.createImage({
        width: Math.max(1, w),
        height: Math.max(1, h),
        format,
      });
      made.push(created);
      return created;
    };
    try {
      const luma_levels = () =>
        Array.from({ length: LEVELS }, (_, level) =>
          image("r8ui", width >> level, height >> level),
        );
      const flow_sizes = flow_level_sizes(width, height);
      const flow_levels = () =>
        flow_sizes.map(([w, h]) => image("rg16i", w, h));
      this.#luma = [luma_levels(), luma_levels()];
      this.#flow = [flow_levels(), flow_levels()];
      const histogram_width =
        HISTOGRAM_BINS * HISTOGRAMS_PER_SIDE * HISTOGRAMS_PER_SIDE;
      this.#histogram = image("r32ui", histogram_width, 1);
      this.#previous_histogram = image("r32f", histogram_width, 1);
      this.#histogram_temporary = image("r32ui", 3, 1);
      this.result = {
        vectors: image("rg16i", ...flow_sizes[0]),
        sceneChange: image("r32ui", 3, 1),
      };
    } catch (error) {
      for (const created of made) gpu.destroy(created);
      this.#passes.destroy();
      throw error;
    }
  }

  /**
   * Records finding the motion between the last frame and `color`, the
   * frame about to be shown: rgba8 with sRGB values, read as they are.
   * `reset` forgets the last frame, after a cut.
   */
  record(commands: GpuCommands, color: GpuImage, reset: boolean): void {
    const { width, height } = this;
    reset ||= this.#first;
    this.#first = false;
    this.#frame_index = reset ? 0 : this.#frame_index + 1;
    if (reset) {
      const cleared = [
        this.#histogram_temporary,
        this.result.sceneChange,
        this.#histogram,
        this.#previous_histogram,
        ...this.#luma[0],
        ...this.#luma[1],
      ];
      for (const image of cleared) commands.clearImage(image, [0, 0, 0, 0]);
      commands.barrier();
    }

    const odd = (this.#frame & 1) === 1;
    const luma = this.#luma[odd ? 1 : 0];
    const previous_luma = this.#luma[odd ? 0 : 1];
    const constants = this.#constants;
    const ints = new Int32Array(constants);
    const words = new Uint32Array(constants);
    const floats = new Float32Array(constants);
    ints.set([width, height], 0);
    words.set([0, LEVELS, this.#frame_index, 0], 2); // 0: sRGB colors
    floats.set([0, 1], 6); // brightness range, only used for HDR

    const resources: Record<string, GpuResource> = {
      r_input_color: color,
      r_optical_flow_input: luma[0],
      rw_optical_flow_scd_histogram: this.#histogram,
      rw_optical_flow_scd_previous_histogram: this.#previous_histogram,
      rw_optical_flow_scd_temp: this.#histogram_temporary,
      rw_optical_flow_scd_output: this.result.sceneChange,
      cbOF: constants,
    };
    luma.forEach((image, level) => {
      resources[
        level === 0
          ? "rw_optical_flow_input"
          : `rw_optical_flow_input_level_${level}`
      ] = image;
    });
    const passes = this.#passes;
    const run = (
      program: keyof typeof OPTICAL_FLOW_PASSES,
      groups: [number, number, number?],
    ) => {
      commands.compute(passes[program], resources, groups);
      commands.barrier();
    };

    // brightness, its pyramid, and scene change detection
    run("prepareLuma", [
      Math.floor((Math.floor((width + 1) / 2) + 15) / 16),
      Math.floor((Math.floor((height + 1) / 2) + 15) / 16),
    ]);
    run("computeLuminancePyramid", spd_setup(width, height, 4).groups);
    const strata_width = Math.floor(
      Math.floor(width / 4) / HISTOGRAMS_PER_SIDE,
    );
    run("generateScdHistogram", [
      Math.floor((strata_width + 31) / 32),
      16,
      HISTOGRAMS_PER_SIDE * HISTOGRAMS_PER_SIDE,
    ]);
    run("computeScdDivergence", [
      HISTOGRAMS_PER_SIDE * HISTOGRAMS_PER_SIDE,
      HISTOGRAM_SHIFTS,
    ]);

    // search from the coarsest level to the finest, each starting from the last
    const flow_sizes = flow_level_sizes(width, height);
    for (let level = LEVELS - 1; level >= 0; level--) {
      const odd_level = (level & 1) === 1;
      const flow_a = this.#flow[odd !== odd_level ? 1 : 0];
      const flow_b = this.#flow[odd !== odd_level ? 0 : 1];
      words[2] = level;
      resources.r_optical_flow_input = luma[level];
      resources.r_optical_flow_previous_input = previous_luma[level];
      resources.rw_optical_flow = flow_a[level];
      resources.r_optical_flow_previous = flow_b[level];

      const luma_width = Math.max(width >> level, 1);
      const luma_height = Math.max(height >> level, 1);
      run("computeOpticalFlowAdvanced", [
        Math.floor((Math.floor((luma_width + 3) / 4) * 16 + 63) / 64),
        Math.floor((luma_height + 15) / 16),
      ]);

      // smooth what the search found
      resources.r_optical_flow_previous = flow_a[level];
      resources.rw_optical_flow =
        level === 0 ? this.result.vectors : flow_b[level];
      const [level_width, level_height] = flow_sizes[level];
      run("filterOpticalFlow", [
        Math.floor((level_width + 15) / 16),
        Math.floor((level_height + 3) / 4),
      ]);

      // and hand it to the next finer level as its starting point
      if (level > 0) {
        resources.r_optical_flow = flow_b[level];
        resources.rw_optical_flow_next_level = flow_b[level - 1];
        const [next_width, next_height] = flow_sizes[level - 1];
        run("scaleOpticalFlowAdvanced", [
          Math.floor((next_width + 3) / 4),
          Math.floor((next_height + 3) / 4),
        ]);
      }
    }
    this.#frame = (this.#frame + 1) % 4;
  }

  /** Frees the images; the GPU itself stays open */
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    const images = [
      ...this.#luma.flat(),
      ...this.#flow.flat(),
      this.#histogram,
      this.#previous_histogram,
      this.#histogram_temporary,
      this.result.vectors,
      this.result.sceneChange,
    ];
    for (const image of images) this.gpu.destroy(image);
    this.#passes.destroy();
  }
}

/** The size of the motion images at each level: one vector per 8×8 block, halved per level */
function flow_level_sizes(width: number, height: number): [number, number][] {
  const sizes: [number, number][] = [
    [
      Math.ceil(width / OPTICAL_FLOW_BLOCK_SIZE),
      Math.ceil(height / OPTICAL_FLOW_BLOCK_SIZE),
    ],
  ];
  for (let level = 1; level < LEVELS; level++) {
    const [w, h] = sizes[level - 1];
    sizes.push([Math.ceil(w / 2), Math.ceil(h / 2)]);
  }
  return sizes;
}
