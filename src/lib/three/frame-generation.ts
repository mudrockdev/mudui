/**
 * Frame generation: makes an extra frame between two rendered ones, so an
 * animation shows twice the frames it renders.
 *
 * It runs on the CPU. The renderer knows how far every pixel moved between
 * two frames (its motion vectors). Three steps make the frame in between:
 *
 * 1. Each pixel's motion is moved back to where the pixel was halfway, the
 *    nearer surface winning where several land on the same spot.
 * 2. Surfaces that grow on screen leave thin cracks in that motion field;
 *    they are closed from the nearest surface around them.
 * 3. Every pixel that has a motion takes its color from where it ends up in
 *    the newer frame. What is left is background that a moving object hid
 *    in the newer frame; it comes from the older frame, moved along with
 *    the background next to it.
 *
 * This adds latency: the in-between frame can only be made once
 * the newer frame is rendered. It also works best for smooth motion; things
 * that appear or change color suddenly just switch over.
 */
import type { RgbaImage } from "../renderer/image.js";
import type { RenderedFrame } from "./renderer.js";

/**
 * A frame between `previous` and `next` (both from the same renderer, at
 * the same size). `t` is how far along: 0 is `previous`, 1 is `next`
 * (default 0.5, halfway).
 */
export function generateFrame(
  previous: RgbaImage,
  next: RenderedFrame,
  t = 0.5,
): RgbaImage {
  const { width, height } = next;
  if (previous.width !== width || previous.height !== height)
    throw new Error(
      `Frame generation needs two frames of the same size, but got ${previous.width}×${previous.height} and ${width}×${height}.`,
    );
  const size = width * height;
  const pixels = new Uint8Array(size * 4);
  // what landed on each pixel: its depth, and how far it moves in all
  const depth = new Float32Array(size).fill(Infinity);
  const moved = new Float32Array(size * 2);
  // what is at each pixel: HOLE, SURFACE or BACKGROUND
  const filled = new Uint8Array(size);
  const back = 1 - t;

  // 1. move each pixel's motion back to where the pixel was at `t`
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const mx = next.motion[i * 2];
      const my = next.motion[i * 2 + 1];
      const tx = Math.round(x - mx * back);
      const ty = Math.round(y - my * back);
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
      const target = ty * width + tx;
      const z = next.depth[i];
      // where nothing was drawn, the background stays put (and gives way to
      // any surface), so it can't plug the cracks of a growing surface
      if (z === Infinity) {
        if (!filled[target]) filled[target] = BACKGROUND;
        continue;
      }
      if (filled[target] === SURFACE && z >= depth[target]) continue;
      filled[target] = SURFACE;
      depth[target] = z;
      moved[target * 2] = mx;
      moved[target * 2 + 1] = my;
    }
  }

  // 2. close cracks: a pixel without surface, with surface on two opposite sides
  for (let pass = 0; pass < 2; pass++)
    close_cracks(width, height, filled, depth, moved);

  // 3. take each pixel's color from where it ends up in the newer frame
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (filled[i] === HOLE) continue;
      const sx = clamp(Math.round(x + moved[i * 2] * back), width);
      const sy = clamp(Math.round(y + moved[i * 2 + 1] * back), height);
      const from = (sy * width + sx) * 4;
      pixels.set(next.pixels.subarray(from, from + 4), i * 4);
    }
  }

  // the rest was hidden in the newer frame: take it from the older one,
  // following the motion of the background next to it (the farther of the
  // nearest filled pixels on the row)
  const nearest_left = new Int32Array(width);
  const nearest_right = new Int32Array(width);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let last = -1;
    for (let x = 0; x < width; x++) {
      if (filled[row + x] !== HOLE) last = x;
      nearest_left[x] = last;
    }
    last = -1;
    for (let x = width - 1; x >= 0; x--) {
      if (filled[row + x] !== HOLE) last = x;
      nearest_right[x] = last;
    }
    for (let x = 0; x < width; x++) {
      const i = row + x;
      if (filled[i] !== HOLE) continue;
      const left = nearest_left[x];
      const right = nearest_right[x];
      let mx = 0;
      let my = 0;
      if (left >= 0 || right >= 0) {
        const source =
          left >= 0 && (right < 0 || depth[row + left] >= depth[row + right])
            ? row + left
            : row + right;
        mx = moved[source * 2];
        my = moved[source * 2 + 1];
      }
      const sx = clamp(Math.round(x - mx * t), width);
      const sy = clamp(Math.round(y - my * t), height);
      const from = (sy * width + sx) * 4;
      pixels.set(previous.pixels.subarray(from, from + 4), i * 4);
    }
  }
  return { width, height, pixels };
}

const HOLE = 0;
const SURFACE = 1;
const BACKGROUND = 2;

function clamp(value: number, size: number): number {
  return value < 0 ? 0 : value >= size ? size - 1 : value;
}

/** Pairs of opposite neighbours: left/right, up/down and the two diagonals */
const OPPOSITE = [
  [-1, 0, 1, 0],
  [0, -1, 0, 1],
  [-1, -1, 1, 1],
  [1, -1, -1, 1],
];

/**
 * Fills pixels without a surface that have surface on two opposite sides:
 * those are cracks in a surface that grew on screen. They take the motion of
 * the nearest surface around them.
 */
function close_cracks(
  width: number,
  height: number,
  filled: Uint8Array,
  depth: Float32Array,
  moved: Float32Array,
) {
  const closed: number[] = [];
  const sources: number[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (filled[i] === SURFACE) continue;
      let crack = false;
      for (const [ax, ay, bx, by] of OPPOSITE) {
        if (
          filled[i + ay * width + ax] === SURFACE &&
          filled[i + by * width + bx] === SURFACE
        ) {
          crack = true;
          break;
        }
      }
      if (!crack) continue;
      // the nearest of the 8 neighbours
      let source = -1;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const n = i + dy * width + dx;
          if (filled[n] === SURFACE && (source < 0 || depth[n] < depth[source]))
            source = n;
        }
      }
      closed.push(i);
      sources.push(source);
    }
  }
  // applied afterwards, so a pass only reads pixels from before it
  for (let k = 0; k < closed.length; k++) {
    const i = closed[k];
    const source = sources[k];
    filled[i] = SURFACE;
    depth[i] = depth[source];
    moved[i * 2] = moved[source * 2];
    moved[i * 2 + 1] = moved[source * 2 + 1];
  }
}
