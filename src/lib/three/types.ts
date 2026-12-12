/** How `ThreeView` scales rendered frames up to the size they are shown at */
export type Upscaler = "fsr" | "bilinear" | "none";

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
}
