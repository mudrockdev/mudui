/**
 * Images in the cell grid: fitting an image into a box of cells, scaling its
 * pixels, and painting them with half-block characters (`▀`), two pixels per
 * cell. Terminals with a graphics protocol show real pixels on top of this
 * (see `runtime/graphics.ts`), but every image is painted into the cells
 * first, so clipping, overlays, tests and plain terminals all work the same.
 */
import type { Rect } from "./geometry.js";
import { DEFAULT_COLOR, TRUECOLOR, type Color } from "./style.js";

/**
 * Raw pixels: `width * height` pixels, row by row from the top left, 4 bytes
 * each (red, green, blue, alpha; alpha 0 is fully transparent).
 *
 * Treat an image as read-only once it is shown: mudui caches scaled copies by
 * object. To show new pixels, pass a new object (the `pixels` buffer itself
 * may be reused).
 */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

/**
 * How an image fills its box:
 *
 * - `contain` (default): as large as fits, keeping its aspect ratio; the rest
 *   of the box stays empty
 * - `cover`: fills the whole box, keeping its aspect ratio; the edges that
 *   don't fit are cut off
 * - `fill`: stretched to the box
 */
export type ImageFit = "contain" | "cover" | "fill";

/** The size of one terminal cell, in pixels */
export interface CellSize {
  width: number;
  height: number;
}

/**
 * The cell size used until the terminal reports its own. Only the ratio
 * matters for layout, and most terminal fonts are about twice as tall as wide.
 */
export const DEFAULT_CELL_SIZE: CellSize = { width: 10, height: 20 };

/** A part of an image, in (fractional) image pixels */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Whether `value` looks like an {@link RgbaImage} with the right number of bytes */
export function isRgbaImage(value: unknown): value is RgbaImage {
  if (!value || typeof value !== "object") return false;
  const { width, height, pixels } = value as Partial<RgbaImage>;
  return (
    typeof width === "number" &&
    typeof height === "number" &&
    width >= 1 &&
    height >= 1 &&
    pixels instanceof Uint8Array &&
    pixels.length >= width * height * 4
  );
}

/** The size an image would have at its own resolution, in cells (at least 1×1) */
export function naturalCells(
  image: RgbaImage,
  cell: CellSize,
): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(image.width / cell.width)),
    height: Math.max(1, Math.round(image.height / cell.height)),
  };
}

/** How many rows an image takes per column, keeping its aspect ratio */
export function rowsPerColumn(image: RgbaImage, cell: CellSize): number {
  return image.height / cell.height / (image.width / cell.width);
}

/**
 * Where an image goes inside `area` (in cells), and which part of it is shown.
 * `null` when there is no room.
 */
export function fitImage(
  image: RgbaImage,
  area: Rect,
  fit: ImageFit,
  cell: CellSize,
): { rect: Rect; crop: Crop } | null {
  if (area.width <= 0 || area.height <= 0) return null;
  const full: Crop = { x: 0, y: 0, width: image.width, height: image.height };
  if (fit === "fill") return { rect: area, crop: full };

  const area_width = area.width * cell.width;
  const area_height = area.height * cell.height;

  if (fit === "cover") {
    const scale = Math.max(
      area_width / image.width,
      area_height / image.height,
    );
    const width = area_width / scale;
    const height = area_height / scale;
    return {
      rect: area,
      crop: {
        x: (image.width - width) / 2,
        y: (image.height - height) / 2,
        width,
        height,
      },
    };
  }

  const scale = Math.min(area_width / image.width, area_height / image.height);
  const columns = clamp(
    Math.round((image.width * scale) / cell.width),
    1,
    area.width,
  );
  const rows = clamp(
    Math.round((image.height * scale) / cell.height),
    1,
    area.height,
  );
  return {
    rect: {
      x: area.x + Math.floor((area.width - columns) / 2),
      y: area.y + Math.floor((area.height - rows) / 2),
      width: columns,
      height: rows,
    },
    crop: full,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** For one axis: which source pixels each output pixel reads, and how much of each */
interface AxisWeights {
  first: Int32Array;
  count: Int32Array;
  /** `taps` weights per output pixel */
  weights: Float32Array;
  taps: number;
}

/**
 * Weights for scaling `length` source pixels starting at `start` (a
 * fractional position on an axis of `size` pixels) to `out` pixels. Shrinking
 * averages every source pixel an output pixel covers; enlarging blends the
 * two nearest source pixels (bilinear).
 */
function axis_weights(
  start: number,
  length: number,
  size: number,
  out: number,
): AxisWeights {
  const scale = length / out;
  const taps = scale > 1 ? Math.ceil(scale) + 2 : 2;
  const first = new Int32Array(out);
  const count = new Int32Array(out);
  const weights = new Float32Array(out * taps);

  for (let i = 0; i < out; i++) {
    const base = i * taps;
    if (scale > 1) {
      // the output pixel covers [from, to) in source pixels
      const from = start + i * scale;
      const to = from + scale;
      let lo = Math.max(0, Math.floor(from));
      const hi = Math.min(size, Math.ceil(to));
      if (hi <= lo) lo = Math.max(0, hi - 1);
      first[i] = lo;
      let total = 0;
      let n = 0;
      for (let s = lo; s < hi && n < taps; s++, n++) {
        const w = Math.min(to, s + 1) - Math.max(from, s);
        weights[base + n] = Math.max(0, w);
        total += Math.max(0, w);
      }
      count[i] = n;
      if (total > 0) for (let k = 0; k < n; k++) weights[base + k] /= total;
      else if (n > 0) weights[base] = 1;
    } else {
      // pixel centers: output pixel i sits at source position `center`
      const center = start + (i + 0.5) * scale - 0.5;
      const lo = Math.floor(center);
      const t = center - lo;
      const a = clamp(lo, 0, size - 1);
      const b = clamp(lo + 1, 0, size - 1);
      first[i] = a;
      if (a === b) {
        count[i] = 1;
        weights[base] = 1;
      } else {
        count[i] = 2;
        weights[base] = 1 - t;
        weights[base + 1] = t;
      }
    }
  }
  return { first, count, weights, taps };
}

/**
 * Scales the `crop` part of an image to `width`×`height` pixels. Colors are
 * weighted by alpha, so transparent pixels don't darken the edges around them.
 */
export function resample(
  image: RgbaImage,
  crop: Crop,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  if (width <= 0 || height <= 0) return out;
  const src = image.pixels;
  const sw = image.width;

  // the exact size, uncropped: a plain copy
  if (
    width === image.width &&
    height === image.height &&
    crop.x === 0 &&
    crop.y === 0 &&
    crop.width === image.width &&
    crop.height === image.height
  ) {
    out.set(src.subarray(0, width * height * 4));
    return out;
  }

  const xs = axis_weights(crop.x, crop.width, image.width, width);
  const ys = axis_weights(crop.y, crop.height, image.height, height);

  // the source rows that some output row reads
  let row_lo = image.height;
  let row_hi = 0;
  for (let y = 0; y < height; y++) {
    row_lo = Math.min(row_lo, ys.first[y]);
    row_hi = Math.max(row_hi, ys.first[y] + ys.count[y]);
  }
  const rows = Math.max(0, row_hi - row_lo);

  // first pass: scale each needed row horizontally (premultiplied, as floats)
  const tmp = new Float32Array(rows * width * 4);
  for (let r = 0; r < rows; r++) {
    const row = (row_lo + r) * sw * 4;
    const line = r * width * 4;
    for (let x = 0; x < width; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      const base = x * xs.taps;
      const first = xs.first[x];
      for (let k = 0; k < xs.count[x]; k++) {
        const w = xs.weights[base + k];
        const p = row + (first + k) * 4;
        const a = src[p + 3] * w;
        red += src[p] * a;
        green += src[p + 1] * a;
        blue += src[p + 2] * a;
        alpha += a;
      }
      const o = line + x * 4;
      tmp[o] = red;
      tmp[o + 1] = green;
      tmp[o + 2] = blue;
      tmp[o + 3] = alpha;
    }
  }

  // second pass: vertically, then undo the alpha weighting
  for (let y = 0; y < height; y++) {
    const base = y * ys.taps;
    const first = ys.first[y] - row_lo;
    for (let x = 0; x < width; x++) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      for (let k = 0; k < ys.count[y]; k++) {
        const w = ys.weights[base + k];
        const p = ((first + k) * width + x) * 4;
        red += tmp[p] * w;
        green += tmp[p + 1] * w;
        blue += tmp[p + 2] * w;
        alpha += tmp[p + 3] * w;
      }
      const o = (y * width + x) * 4;
      if (alpha > 0) {
        out[o] = red / alpha + 0.5;
        out[o + 1] = green / alpha + 0.5;
        out[o + 2] = blue / alpha + 0.5;
        out[o + 3] = alpha + 0.5;
      }
    }
  }
  return out;
}

/** Scaled copies for the half-block painter, by image (the latest size only) */
const scaled_cache = new WeakMap<
  RgbaImage,
  { key: string; pixels: Uint8Array }
>();

/** The `crop` part of `image` scaled to `width`×`height`, cached while the inputs stay the same */
export function scaledPixels(
  image: RgbaImage,
  crop: Crop,
  width: number,
  height: number,
): Uint8Array {
  const key = `${crop.x},${crop.y},${crop.width},${crop.height},${width},${height}`;
  const cached = scaled_cache.get(image);
  if (cached?.key === key) return cached.pixels;
  const pixels = resample(image, crop, width, height);
  scaled_cache.set(image, { key, pixels });
  return pixels;
}

/** A pixel as an encoded truecolor value */
function rgb(pixels: Uint8Array, i: number): Color {
  return TRUECOLOR | (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
}

/**
 * Blends the pixel at `i` over `under` in place. Over a truecolor background
 * the result is exact. Other backgrounds (the terminal's default, palette
 * colors) have no known RGB value, so pixels are either shown or not.
 * Returns whether the pixel is visible.
 */
function blend(pixels: Uint8Array, i: number, under: Color): boolean {
  const a = pixels[i + 3];
  if (a === 255) return true;
  if (under >= 0 && under & TRUECOLOR) {
    if (a === 0) return false;
    const t = a / 255;
    pixels[i] = pixels[i] * t + ((under >> 16) & 0xff) * (1 - t) + 0.5;
    pixels[i + 1] = pixels[i + 1] * t + ((under >> 8) & 0xff) * (1 - t) + 0.5;
    pixels[i + 2] = pixels[i + 2] * t + (under & 0xff) * (1 - t) + 0.5;
    pixels[i + 3] = 255;
    return true;
  }
  return a >= 128;
}

/** What to write into one cell */
export interface BlockCell {
  char: string;
  fg: Color;
  bg: Color;
}

/** The two pixels of the cell being painted, so blending doesn't change the cached pixels */
const scratch = new Uint8Array(8);

/** The cell for a top and a bottom pixel (indexes into `pixels`), drawn over the background `under`. */
export function blockCell(
  pixels: Uint8Array,
  top: number,
  bottom: number,
  under: Color,
  into: BlockCell,
): BlockCell {
  scratch.set(pixels.subarray(top, top + 4), 0);
  scratch.set(pixels.subarray(bottom, bottom + 4), 4);
  const show_top = blend(scratch, 0, under);
  const show_bottom = blend(scratch, 4, under);
  if (show_top && show_bottom) {
    const t = rgb(scratch, 0);
    const b = rgb(scratch, 4);
    if (t === b) {
      into.char = " ";
      into.fg = DEFAULT_COLOR;
      into.bg = t;
    } else {
      into.char = "▀";
      into.fg = t;
      into.bg = b;
    }
  } else if (show_top) {
    into.char = "▀";
    into.fg = rgb(scratch, 0);
    into.bg = under;
  } else if (show_bottom) {
    into.char = "▄";
    into.fg = rgb(scratch, 4);
    into.bg = under;
  } else {
    into.char = " ";
    into.fg = DEFAULT_COLOR;
    into.bg = under;
  }
  return into;
}
