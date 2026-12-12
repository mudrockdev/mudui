// Helpers the FSR 3 parts share
import type { Gpu, GpuProgram, ShaderProgram } from "../../gpu/vulkan.js";

const float = new Float32Array(1);
const float_word = new Uint32Array(float.buffer);

/** The bits of a 32-bit float, as an unsigned integer (like GLSL's floatBitsToUint) */
export function float_bits(value: number): number {
  float[0] = value;
  return float_word[0];
}

const half = new Float16Array(2);
const half_word = new Uint32Array(half.buffer);

/** Two 16-bit floats in one 32-bit word, the first in the low half (like GLSL's packHalf2x16) */
export function pack_half2(low: number, high: number): number {
  half[0] = low;
  half[1] = high;
  return half_word[0];
}

/** An effect's passes as programs on one GPU, and a way to free them all */
export type Programs<T extends Record<string, ShaderProgram>> = {
  [name in keyof T]: GpuProgram;
} & { destroy(): void };

/**
 * Makes a program of every pass. Throws a GpuError that says why when the
 * GPU can't run them.
 */
export function programs<T extends Record<string, ShaderProgram>>(
  gpu: Gpu,
  passes: T,
  effect: string,
): Programs<T> {
  const made: GpuProgram[] = [];
  const result: Record<string, unknown> = {
    destroy() {
      for (const program of made) gpu.destroy(program);
      made.length = 0;
    },
  };
  try {
    for (const [name, pass] of Object.entries(passes)) {
      const program = gpu.createProgram(pass, `${effect} (${name})`);
      made.push(program);
      result[name] = program;
    }
  } catch (error) {
    for (const program of made) gpu.destroy(program);
    throw error;
  }
  return result as Programs<T>;
}

/** How to run AMD's single-pass downsampler over an image, like ffxSpdSetup() in ffx_spd.h */
export interface SpdSetup {
  /** Work groups to dispatch: one per 64×64 tile */
  groups: [number, number];
  /** How many work groups there are in all */
  workGroups: number;
  /** How many mip levels to make below the full size */
  mips: number;
}

/**
 * Sets up the downsampler for an image of this size. `mips` defaults to as
 * many levels as fit, at most 12.
 */
export function spd_setup(
  width: number,
  height: number,
  mips?: number,
): SpdSetup {
  const groups: [number, number] = [
    Math.floor((width - 1) / 64) + 1,
    Math.floor((height - 1) / 64) + 1,
  ];
  return {
    groups,
    workGroups: groups[0] * groups[1],
    mips: mips ?? Math.min(Math.floor(Math.log2(Math.max(width, height))), 12),
  };
}

/** Work groups that cover `width`×`height` pixels with `tile`×`tile` pixels each */
export function tiles(
  width: number,
  height: number,
  tile = 8,
): [number, number] {
  return [Math.ceil(width / tile), Math.ceil(height / tile)];
}
