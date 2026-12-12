// FSR 3's frame interpolation, run on the GPU through Vulkan: it makes the
// frame halfway between two shown frames from the scene's motion vectors,
// its depth and optical flow. The shaders are AMD's, unchanged
// (shaders/ffx/). This file does what AMD's C++ host code does
// (ffx_frameinterpolation.cpp in the FidelityFX SDK 1.1.4).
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

import {
  GpuError,
  type Gpu,
  type GpuBuffer,
  type GpuCommands,
  type GpuFormat,
  type GpuImage,
  type GpuResource,
} from "../../gpu/vulkan.js";
import {
  OPTICAL_FLOW_BLOCK_SIZE,
  type OpticalFlowResult,
} from "./optical-flow.js";
import {
  float_bits,
  programs,
  spd_setup,
  tiles,
  type Programs,
} from "./shared.js";
import {
  ALPHA_JOIN_PROGRAM,
  ALPHA_SPLIT_PROGRAM,
  FRAME_INTERPOLATION_PASSES,
} from "./spirv.js";

/** mudui's own steps that carry alpha through frame generation */
const ALPHA_STEPS = { split: ALPHA_SPLIT_PROGRAM, join: ALPHA_JOIN_PROGRAM };

// Byte size of the cbFI uniform block
const CB_SIZE = 176;

/**
 * The scene's depth and motion, prepared the way FSR 3 reads them: each
 * pixel takes the nearest depth around it, and that pixel's motion. FSR 3's
 * upscaler makes these as it goes; without it,
 * {@link Fsr3FrameInterpolation.prepare} does.
 */
export interface PreparedDepthAndMotion {
  /** r32f: the nearest depth around each pixel */
  dilatedDepth: GpuImage;
  /** rg16f: the motion that goes with it, back to the last frame in UV */
  dilatedMotion: GpuImage;
  /** r32ui: the depth of the last frame, rebuilt from this one, as float bits */
  reconstructedPreviousDepth: GpuImage;
}

/** One frame to make the frame before it from */
export interface InterpolationInput extends PreparedDepthAndMotion {
  /** The frame about to be shown, at the output size: rgba8 with sRGB values */
  current: GpuImage;
  /** What optical flow found between the last frame and `current` */
  opticalFlow: OpticalFlowResult;
  /** The part of the depth and motion images that was drawn into, in pixels */
  renderWidth: number;
  renderHeight: number;
  /** The camera's near and far planes and its vertical field of view in radians */
  near: number;
  far: number;
  fovY: number;
  /** Milliseconds since the last frame */
  deltaTime: number;
  /** Don't interpolate: the last frame was from before a cut or a jump */
  reset: boolean;
}

/** The images frame interpolation keeps between passes, or between frames */
interface InterpolationImages {
  reconstructedDepthInterpolated: GpuImage;
  gameMotionX: GpuImage;
  gameMotionY: GpuImage;
  opticalFlowMotionX: GpuImage;
  opticalFlowMotionY: GpuImage;
  disocclusionMask: GpuImage;
  inpaintingPyramid: GpuImage;
  previousSource: GpuImage;
  defaultDistortion: GpuImage;
  /** The last frame's alpha and this one's, as gray, and the alpha in between */
  previousAlpha: GpuImage;
  currentAlpha: GpuImage;
  interpolatedAlpha: GpuImage;
}

/**
 * FSR 3's frame interpolation for one output size. It keeps the last frame
 * it saw, so feed it every shown frame in order.
 */
export class Fsr3FrameInterpolation {
  readonly gpu: Gpu;
  readonly width: number;
  readonly height: number;
  #passes: Programs<typeof FRAME_INTERPOLATION_PASSES>;
  #alpha_steps: Programs<typeof ALPHA_STEPS>;
  #images: InterpolationImages;
  #counters: GpuBuffer;
  /** Made by {@link makePreparedImages}, when frames aren't upscaled */
  #prepared: PreparedDepthAndMotion | null = null;
  #constants = new ArrayBuffer(CB_SIZE);
  #dispatches = 0;
  #destroyed = false;

  /**
   * Makes the images for frames shown at `width`×`height`. Frames can be
   * rendered at that size or smaller.
   */
  constructor(gpu: Gpu, width: number, height: number) {
    this.gpu = gpu;
    this.width = width;
    this.height = height;
    this.#passes = programs(
      gpu,
      FRAME_INTERPOLATION_PASSES,
      "frame generation",
    );
    try {
      this.#alpha_steps = programs(gpu, ALPHA_STEPS, "frame generation alpha");
    } catch (error) {
      this.#passes.destroy();
      throw error;
    }
    const made: GpuImage[] = [];
    const image = (
      format: GpuFormat,
      w = width,
      h = height,
      mips: number | "all" = 1,
    ) => {
      const created = gpu.createImage({
        width: Math.max(1, w),
        height: Math.max(1, h),
        format,
        mips,
      });
      made.push(created);
      return created;
    };
    try {
      this.#images = {
        reconstructedDepthInterpolated: image("r32ui"),
        gameMotionX: image("r32ui"),
        gameMotionY: image("r32ui"),
        opticalFlowMotionX: image("r32ui"),
        opticalFlowMotionY: image("r32ui"),
        disocclusionMask: image("rg8"),
        inpaintingPyramid: image(
          "rgba16f",
          Math.floor(width / 2),
          Math.floor(height / 2),
          "all",
        ),
        previousSource: image("rgba8"),
        defaultDistortion: image("rg8", 1, 1),
        previousAlpha: image("rgba8"),
        currentAlpha: image("rgba8"),
        interpolatedAlpha: image("rgba8"),
      };
      // two counters the passes share
      this.#counters = gpu.createBuffer(8, "gpu");
    } catch (error) {
      for (const created of made) gpu.destroy(created);
      this.#passes.destroy();
      this.#alpha_steps.destroy();
      throw error;
    }
    // no lens distortion
    gpu.submit((commands) => {
      commands.clearImage(this.#images.defaultDistortion, [0, 0, 0, 0]);
    });

    const ints = new Int32Array(this.#constants);
    // the largest render size is the output size
    ints.set([width, height], 24);
  }

  /**
   * Records preparing the depth and motion of a rendered frame, for when
   * FSR 3's upscaler doesn't run (it prepares them itself). `motion` is in
   * pixels, current minus last, without the jitter; depth goes from 0
   * (near) to 1 (far). Call {@link makePreparedImages} first, before
   * recording starts.
   */
  prepare(
    commands: GpuCommands,
    input: {
      depth: GpuImage;
      motion: GpuImage;
      renderWidth: number;
      renderHeight: number;
    },
  ): PreparedDepthAndMotion {
    const prepared = this.#prepared;
    if (!prepared) {
      throw new GpuError("Call makePreparedImages() before prepare()");
    }
    const { renderWidth, renderHeight } = input;
    const ints = new Int32Array(this.#constants);
    const floats = new Float32Array(this.#constants);
    ints.set([renderWidth, renderHeight], 0);
    floats.set([0, 0], 40); // no jitter
    // motion is current minus previous, in pixels; FSR wants the way back, in UV
    floats.set([-1 / renderWidth, -1 / renderHeight], 42);
    // reconstructed depth is stored as float bits, and found with atomic min
    commands.clearImage(prepared.reconstructedPreviousDepth, [
      float_bits(1),
      float_bits(1),
      float_bits(1),
      float_bits(1),
    ]);
    commands.barrier();
    commands.compute(
      this.#passes.reconstructAndDilate,
      {
        r_input_motion_vectors: input.motion,
        r_input_depth: input.depth,
        rw_reconstructed_depth_previous_frame:
          prepared.reconstructedPreviousDepth,
        rw_dilated_motion_vectors: prepared.dilatedMotion,
        rw_dilated_depth: prepared.dilatedDepth,
        cbFI: this.#constants,
      },
      tiles(renderWidth, renderHeight),
    );
    commands.barrier();
    return prepared;
  }

  /**
   * Makes the images {@link prepare} writes, unless they are there already.
   * Making images runs GPU work, so this can't happen while recording.
   */
  makePreparedImages(): void {
    if (this.#prepared) return;
    const { gpu, width, height } = this;
    const made: GpuImage[] = [];
    try {
      for (const format of ["r32f", "rg16f", "r32ui"] as const) {
        made.push(gpu.createImage({ width, height, format }));
      }
    } catch (error) {
      for (const image of made) gpu.destroy(image);
      throw error;
    }
    const [dilatedDepth, dilatedMotion, reconstructedPreviousDepth] = made;
    this.#prepared = {
      dilatedDepth,
      dilatedMotion,
      reconstructedPreviousDepth,
    };
  }

  /**
   * Records making the frame halfway between the last frame and
   * `input.current` into `output`, an rgba8 image of the output size, with
   * sRGB values and alpha. Returns false when there was nothing to interpolate from,
   * on the first frame or a reset; `output` is then not a usable frame.
   */
  record(
    commands: GpuCommands,
    input: InterpolationInput,
    output: GpuImage,
  ): boolean {
    const images = this.#images;
    const { width, height } = this;
    const { renderWidth, renderHeight } = input;
    const reset = this.#dispatches === 0 || input.reset;
    this.#dispatches++;
    const constants = this.#write_constants(input, reset);

    const resources: Record<string, GpuResource> = {
      r_input_distortion_field: images.defaultDistortion,
      r_dilated_depth: input.dilatedDepth,
      r_dilated_motion_vectors: input.dilatedMotion,
      r_reconstructed_depth_previous_frame: input.reconstructedPreviousDepth,
      r_reconstructed_depth_interpolated_frame:
        images.reconstructedDepthInterpolated,
      rw_reconstructed_depth_interpolated_frame:
        images.reconstructedDepthInterpolated,
      r_game_motion_vector_field_x: images.gameMotionX,
      rw_game_motion_vector_field_x: images.gameMotionX,
      r_game_motion_vector_field_y: images.gameMotionY,
      rw_game_motion_vector_field_y: images.gameMotionY,
      r_optical_flow_motion_vector_field_x: images.opticalFlowMotionX,
      rw_optical_flow_motion_vector_field_x: images.opticalFlowMotionX,
      r_optical_flow_motion_vector_field_y: images.opticalFlowMotionY,
      rw_optical_flow_motion_vector_field_y: images.opticalFlowMotionY,
      r_disocclusion_mask: images.disocclusionMask,
      rw_disocclusion_mask: images.disocclusionMask,
      r_inpainting_pyramid: images.inpaintingPyramid,
      r_previous_interpolation_source: images.previousSource,
      r_current_interpolation_source: input.current,
      r_present_backbuffer: input.current,
      r_optical_flow: input.opticalFlow.vectors,
      r_optical_flow_scd: input.opticalFlow.sceneChange,
      r_output: output,
      rw_output: output,
      FrameInterpolationRWCounters: this.#counters,
      FrameInterpolationCounters: this.#counters,
      cbFI: constants,
    };
    const pyramid = images.inpaintingPyramid;
    for (let mip = 0; mip < 12; mip++) {
      resources[`rw_inpainting_pyramid${mip}`] = {
        image: pyramid,
        mip: Math.min(mip, pyramid.mips - 1),
      };
    }
    const passes = this.#passes;
    const run = (
      program: keyof typeof FRAME_INTERPOLATION_PASSES,
      groups: [number, number],
    ) => {
      commands.compute(passes[program], resources, groups);
      commands.barrier();
    };
    const render_groups = tiles(renderWidth, renderHeight);
    const display_groups = tiles(width, height);

    run("setup", render_groups);
    // the motion of the frame in between: skipped after a reset, with nothing to move from
    if (!reset) {
      commands.clearImage(images.reconstructedDepthInterpolated, [
        float_bits(1),
        float_bits(1),
        float_bits(1),
        float_bits(1),
      ]);
      commands.barrier();
      run("reconstructPreviousDepth", render_groups);
      run("gameMotionVectorField", render_groups);
      const game_spd = spd_setup(renderWidth, renderHeight);
      resources.cbInpaintingPyramid = Uint32Array.of(
        game_spd.mips,
        game_spd.workGroups,
        0,
        0,
      );
      run("computeGameVectorFieldInpaintingPyramid", game_spd.groups);
      run("opticalFlowVectorField", [
        Math.floor((width / OPTICAL_FLOW_BLOCK_SIZE + 7) / 8),
        Math.floor((height / OPTICAL_FLOW_BLOCK_SIZE + 7) / 8),
      ]);
      run("disocclusionMask", render_groups);
    }
    // interpolate the colors, then fill the holes nothing moved into
    const display_spd = spd_setup(width, height);
    const finish_frame = (
      previous: GpuImage,
      current: GpuImage,
      target: GpuImage,
    ) => {
      resources.r_previous_interpolation_source = previous;
      resources.r_current_interpolation_source = current;
      resources.r_present_backbuffer = current;
      resources.r_output = target;
      resources.rw_output = target;
      run("pass", display_groups);
      resources.cbInpaintingPyramid = Uint32Array.of(
        display_spd.mips,
        display_spd.workGroups,
        0,
        0,
      );
      run("computeInpaintingPyramid", display_spd.groups);
      run("inpainting", display_groups);
    };
    finish_frame(images.previousSource, input.current, output);

    // AMD's passes use alpha for their own bookkeeping; mudui interpolates
    // it the same way as colors, as a gray image, with the same motion
    const steps = this.#alpha_steps;
    commands.compute(
      steps.split,
      { frame: input.current, alpha: images.currentAlpha },
      display_groups,
    );
    commands.barrier();
    if (!reset) {
      finish_frame(
        images.previousAlpha,
        images.currentAlpha,
        images.interpolatedAlpha,
      );
      commands.compute(
        steps.join,
        { alpha: images.interpolatedAlpha, generated: output },
        display_groups,
      );
      commands.barrier();
    }

    // keep this frame, to interpolate from next time
    commands.copyImage(input.current, images.previousSource);
    commands.copyImage(images.currentAlpha, images.previousAlpha);
    commands.barrier();
    return !reset;
  }

  /** Fills in cbFI, like ffx_frameinterpolation.cpp's dispatch does */
  #write_constants(input: InterpolationInput, reset: boolean): ArrayBuffer {
    const ints = new Int32Array(this.#constants);
    const words = new Uint32Array(this.#constants);
    const floats = new Float32Array(this.#constants);
    const { width, height } = this;
    const { renderWidth, renderHeight } = input;

    ints.set([renderWidth, renderHeight], 0);
    ints.set([width, height], 2);
    floats.set([1 / width, 1 / height], 4);
    floats.set([input.near, input.far], 6);
    ints.set([width, height], 8); // the upscaled size
    ints.set([0, reset ? 1 : 0], 10); // mode, reset

    // device depth to view depth, for depth from 0 (near) to 1 (far)
    const near = Math.min(input.near, input.far);
    const far = Math.max(input.near, input.far);
    const q = far / (near - far);
    const aspect = renderWidth / renderHeight;
    const cot_half_fov = 1 / Math.tan(input.fovY / 2);
    floats.set([-q, q * near, aspect / cot_half_fov, 1 / cot_half_fov], 12);

    floats[16] = input.deltaTime;
    ints[17] = 0; // no separate frame without the interface
    ints.set([1, 1], 18); // the size of the default distortion field
    floats.set([1 / width, 1 / height], 20); // optical flow scale
    ints[22] = OPTICAL_FLOW_BLOCK_SIZE;
    words[23] = 0; // no debug drawing
    // 24-25: the largest render size, set once
    ints.set([0, 0], 26); // optical flow at full size, one instance
    ints.set([0, 0, width, height], 28); // interpolate the whole frame
    floats.set([0, 0, 0], 32); // debug bar color
    words[35] = 0; // sRGB colors
    floats.set([0, 1], 36); // brightness range, only used for HDR
    const horizontal_fov = 2 * Math.atan(Math.tan(input.fovY / 2) * aspect);
    floats[38] = Math.tan(horizontal_fov / 2);
    // 40-43: jitter and motion vector scale, set by prepare()
    return this.#constants.slice(0);
  }

  /** Frees the images; the GPU itself stays open */
  destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    const images = [
      ...Object.values(this.#images),
      ...Object.values(this.#prepared ?? {}),
    ];
    for (const image of images) this.gpu.destroy(image);
    this.#counters.destroy();
    this.#passes.destroy();
    this.#alpha_steps.destroy();
  }
}
