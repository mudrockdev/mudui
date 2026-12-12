/**
 * FSR 1 on the GPU: AMD's own `ffx_fsr1.h` shaders, compiled to SPIR-V
 * (see `shaders/fsr1/`) and run through Vulkan. It gives the same picture as
 * {@link fsrUpscale}, the CPU port, much faster.
 */
import type { RgbaImage } from "../renderer/image.js";
import {
  sharedGpu,
  sharedGpuError,
  GpuError,
  type Gpu,
  type GpuBuffer,
  type GpuKernel,
} from "../gpu/vulkan.js";
import type { FsrOptions } from "./fsr.js";
import { EASU_SPIRV, RCAS_SPIRV } from "./fsr-spirv.js";

/** The push constants in shaders/fsr1/buffers.glsl: six uvec4s */
const CONSTANTS_SIZE = 96;
/** Both shaders run 8×8 pixels per workgroup */
const GROUP_SIZE = 8;

/**
 * Runs FSR 1 on the GPU through Vulkan. Open one with {@link GpuFsr.open},
 * which throws when there is no usable GPU; then fall back to
 * {@link fsrUpscale}.
 *
 * ```ts
 * let fsr: GpuFsr | null = null;
 * try {
 *   fsr = GpuFsr.open();
 * } catch (error) {
 *   console.warn(`FSR runs on the CPU: ${(error as Error).message}`);
 * }
 * const big = fsr ? fsr.upscale(frame, 1280, 800) : fsrUpscale(frame, 1280, 800);
 * ```
 */
export class GpuFsr {
  #gpu: Gpu;
  #easu: GpuKernel;
  #rcas: GpuKernel;
  #input: GpuBuffer | null = null;
  #upscaled: GpuBuffer | null = null;
  /** RCAS writes here, in GPU memory, and it's copied to #output in one go */
  #sharpened: GpuBuffer | null = null;
  #output: GpuBuffer | null = null;
  #constants = new ArrayBuffer(CONSTANTS_SIZE);
  #closed = false;

  private constructor(gpu: Gpu) {
    this.#gpu = gpu;
    const options = { buffers: 3, constantsSize: CONSTANTS_SIZE };
    this.#easu = gpu.createKernel(Uint8Array.fromBase64(EASU_SPIRV), options);
    try {
      this.#rcas = gpu.createKernel(Uint8Array.fromBase64(RCAS_SPIRV), options);
    } catch (error) {
      gpu.destroyKernel(this.#easu);
      throw error;
    }
  }

  /**
   * Gets FSR ready on the process's GPU. Throws a {@link GpuError} that says
   * why when there is no GPU, or `MUDUI_GPU=off` is set.
   */
  static open(): GpuFsr {
    const gpu = sharedGpu();
    if (!gpu) throw sharedGpuError() ?? new GpuError("There is no GPU");
    return new GpuFsr(gpu);
  }

  /** The name of the GPU it runs on */
  get deviceName(): string {
    return this.#gpu.name;
  }

  /** Upscales an image with EASU to `width`×`height`, then sharpens it with RCAS */
  upscale(
    image: RgbaImage,
    width: number,
    height: number,
    options: FsrOptions = {},
  ): RgbaImage {
    if (this.#closed) throw new GpuError("This GpuFsr was closed");
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    const input_bytes = image.width * image.height * 4;
    const output_pixels = width * height;

    this.#input = this.#fit(this.#input, input_bytes, "upload");
    this.#upscaled = this.#fit(this.#upscaled, output_pixels * 16, "gpu");
    this.#sharpened = this.#fit(this.#sharpened, output_pixels * 4, "gpu");
    this.#output = this.#fit(this.#output, output_pixels * 4, "download");
    this.#input.bytes.set(image.pixels.subarray(0, input_bytes));

    this.#write_constants(image, width, height, options.sharpness ?? 0.2);
    const buffers = [this.#input, this.#upscaled, this.#sharpened];
    const groups: [number, number] = [
      Math.ceil(width / GROUP_SIZE),
      Math.ceil(height / GROUP_SIZE),
    ];
    const constants = new Uint8Array(this.#constants);
    this.#gpu.run([
      { kernel: this.#easu, buffers, constants, groups },
      { kernel: this.#rcas, buffers, constants, groups },
      {
        copy: {
          from: this.#sharpened,
          to: this.#output,
          size: output_pixels * 4,
        },
      },
    ]);
    return {
      width,
      height,
      pixels: this.#output.bytes.slice(0, output_pixels * 4),
    };
  }

  /** Reuses a buffer when it's big enough, or makes a bigger one */
  #fit(
    buffer: GpuBuffer | null,
    size: number,
    use: "upload" | "gpu" | "download",
  ): GpuBuffer {
    if (buffer && buffer.size >= size) return buffer;
    buffer?.destroy();
    return this.#gpu.createBuffer(size, use);
  }

  /**
   * Fills the push constants like FsrEasuCon() and FsrRcasCon() in
   * ffx_fsr1.h do: floats stored in uints.
   */
  #write_constants(
    image: RgbaImage,
    width: number,
    height: number,
    sharpness: number,
  ): void {
    const floats = new Float32Array(this.#constants);
    const uints = new Uint32Array(this.#constants);
    const in_width = image.width;
    const in_height = image.height;
    // con0: output pixel to input pixel
    floats[0] = in_width / width;
    floats[1] = in_height / height;
    floats[2] = (0.5 * in_width) / width - 0.5;
    floats[3] = (0.5 * in_height) / height - 0.5;
    // con1: input pixel to 0-1 image space, and the offset to gather (0)
    floats[4] = 1 / in_width;
    floats[5] = 1 / in_height;
    floats[6] = 1 / in_width;
    floats[7] = -1 / in_height;
    // con2 and con3: from gather (0) to gathers (1), (2) and (3)
    floats[8] = -1 / in_width;
    floats[9] = 2 / in_height;
    floats[10] = 1 / in_width;
    floats[11] = 2 / in_height;
    floats[12] = 0;
    floats[13] = 4 / in_height;
    uints[14] = 0;
    uints[15] = 0;
    // RCAS: sharpness in stops, turned into a linear amount
    floats[16] = Math.pow(2, -Math.max(0, sharpness));
    uints[17] = 0;
    uints[18] = 0;
    uints[19] = 0;
    uints[20] = in_width;
    uints[21] = in_height;
    uints[22] = width;
    uints[23] = height;
  }

  /** Frees the GPU memory this upscaler uses. The GPU itself stays open for others. */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#input?.destroy();
    this.#upscaled?.destroy();
    this.#sharpened?.destroy();
    this.#output?.destroy();
    this.#gpu.destroyKernel(this.#easu);
    this.#gpu.destroyKernel(this.#rcas);
  }
}
