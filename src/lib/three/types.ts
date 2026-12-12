/**
 * How `ThreeView` scales rendered frames up to the size they are shown at:
 *
 * - `"fsr"`: FSR 3 where it can run, FSR 1 everywhere else
 * - `"fsr1"`: always FSR 1
 * - `"bilinear"`: softer, and fast anywhere
 * - `"none"`: leaves the scaling to the terminal
 */
export type Upscaler = "fsr" | "fsr1" | "bilinear" | "none";

/** Numbers about a `ThreeView`, reported about once a second through `onstats` */
export interface ThreeViewStats {
  /** Frames shown per second, generated ones included */
  fps: number;
  /** Frames rendered per second (half of `fps` with frame generation) */
  renderedFps: number;
  /** Average time to render a frame, in milliseconds */
  renderTime: number;
  /** Average time to upscale and generate frames, in milliseconds per shown frame */
  postTime: number;
  /** The size frames are rendered at, in pixels */
  renderWidth: number;
  renderHeight: number;
  /** The size frames are shown at, in pixels */
  outputWidth: number;
  outputHeight: number;
  /** Triangles in the last frame */
  triangles: number;
  /**
   * Where the scene was drawn: the name of the GPU, or `"CPU"` for
   * `SoftwareRenderer`
   */
  renderDevice: string;
  /**
   * What scaled the last frame up: `"fsr3"`, `"fsr1"` or `"bilinear"`.
   * `null` when it was rendered at the size it is shown at, or left to the
   * terminal.
   */
  upscaledWith: "fsr3" | "fsr1" | "bilinear" | null;
  /**
   * Where FSR last ran: the name of the Vulkan device (a GPU, or a software
   * driver like "llvmpipe"), or `"CPU"` for the JavaScript version of FSR 1.
   * `null` until a frame is upscaled with FSR.
   */
  fsrDevice: string | null;
  /**
   * What made the frames in between: `"fsr3"` for FSR 3's frame generation,
   * `"mudui"` for mudui's own. `null` when `frameGeneration` is off.
   */
  frameGeneration: "fsr3" | "mudui" | null;
  /**
   * Why FSR 3 isn't used, when `upscaler` is `"fsr"` and it fell back to
   * FSR 1: no GPU, a software driver, missing GPU features, or a camera that
   * isn't a `PerspectiveCamera`. `null` otherwise.
   */
  fsr3Unavailable: string | null;
}
