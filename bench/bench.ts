import type { RgbaImage } from "../src/lib/index.ts";
import type {
  SceneRenderer,
  ThreeViewStats,
  Upscaler,
} from "../src/lib/three/index.ts";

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
    renderer?: SceneRenderer;
    renderScale?: number;
    upscaler?: Upscaler;
    /** Draw and run FSR on the GPU when there is one (ThreeView's default), or on the CPU */
    gpu?: boolean;
    frameGeneration?: boolean;
    /** Called for every rendered (not generated) frame */
    onframe?: () => void;
    /** The view's stats, about once a second */
    onstats?: (stats: ThreeViewStats) => void;
  };
}
