import type { RgbaImage } from "../src/lib/index.ts";
import type { SoftwareRenderer, Upscaler } from "../src/lib/three/index.ts";

/** Handed to bench scenes through context (key `"bench"`) */
export interface Bench {
  /** Set by the scene: makes one change, without rendering */
  tick?: () => void;
  /** Scene size parameter (rows, lines, ...) */
  count?: number;
  /** Pictures for the Gallery scene, decoded from the sample images */
  images?: RgbaImage[];
  /** Settings for the Three scene's `ThreeView` */
  three?: {
    renderer?: SoftwareRenderer;
    renderScale?: number;
    upscaler?: Upscaler;
    frameGeneration?: boolean;
    /** Called for every rendered (not generated) frame */
    onframe?: () => void;
  };
}
