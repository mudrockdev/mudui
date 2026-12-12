/**
 * Encoders for the terminal graphics protocols: kitty, sixel and iTerm2
 * inline images. Each takes RGBA pixels that are already scaled to the size
 * they are shown at, and returns the escape sequence that draws them at the
 * cursor.
 */
import { deflateSync } from "zlib";
import { encodePng } from "../internal/png.js";

/** Kitty splits the image data into pieces of at most this many base64 characters */
const KITTY_CHUNK = 4096;

/** Whether every pixel is fully opaque (then the alpha channel can be left out) */
function opaque(pixels: Uint8Array): boolean {
  for (let i = 3; i < pixels.length; i += 4)
    if (pixels[i] !== 255) return false;
  return true;
}

function rgb_only(pixels: Uint8Array): Uint8Array {
  const out = new Uint8Array((pixels.length / 4) * 3);
  for (let i = 0, o = 0; i < pixels.length; i += 4, o += 3) {
    out[o] = pixels[i];
    out[o + 1] = pixels[i + 1];
    out[o + 2] = pixels[i + 2];
  }
  return out;
}

/**
 * Kitty graphics protocol: sends the pixels as image `id` and shows them at
 * the cursor, stretched over `columns`×`rows` cells, without moving the
 * cursor. The data is zlib-compressed (fastest level, since animations send
 * a new image every frame), and the terminal is asked not to reply.
 */
export function kittyImage(
  pixels: Uint8Array,
  width: number,
  height: number,
  columns: number,
  rows: number,
  id: number,
): string {
  const has_alpha = !opaque(pixels);
  const data = deflateSync(has_alpha ? pixels : rgb_only(pixels), { level: 1 });
  const encoded = Buffer.from(
    data.buffer,
    data.byteOffset,
    data.byteLength,
  ).toString("base64");

  let out = "";
  for (let start = 0; start < encoded.length; start += KITTY_CHUNK) {
    const more = start + KITTY_CHUNK < encoded.length ? 1 : 0;
    const piece = encoded.slice(start, start + KITTY_CHUNK);
    const control =
      start === 0
        ? `a=T,f=${has_alpha ? 32 : 24},s=${width},v=${height},i=${id},p=1,c=${columns},r=${rows},C=1,q=2,o=z,m=${more}`
        : `m=${more}`;
    out += `\x1b_G${control};${piece}\x1b\\`;
  }
  return out;
}

/** Kitty graphics protocol: deletes image `id`, its placements and its data */
export function kittyDelete(id: number): string {
  return `\x1b_Ga=d,d=I,i=${id},q=2\x1b\\`;
}

/**
 * iTerm2 inline image (also understood by WezTerm and others): a PNG shown at
 * the cursor, stretched over `columns`×`rows` cells.
 */
export function itermImage(
  pixels: Uint8Array,
  width: number,
  height: number,
  columns: number,
  rows: number,
): string {
  const png = encodePng({ width, height, pixels }, 1);
  const encoded = Buffer.from(
    png.buffer,
    png.byteOffset,
    png.byteLength,
  ).toString("base64");
  return `\x1b]1337;File=inline=1;size=${png.length};width=${columns};height=${rows};preserveAspectRatio=0;doNotMoveCursor=1:${encoded}\x07`;
}

/**
 * The sixel palette: 6 levels of red, 7 of green (the eye is most sensitive
 * to green) and 6 of blue, 252 colors in all. A fixed palette is fast enough
 * for animations, and ordered dithering hides the steps between levels.
 */
const RED_LEVELS = 6;
const GREEN_LEVELS = 7;
const BLUE_LEVELS = 6;
const TRANSPARENT = 255;

/** A 4×4 Bayer matrix: thresholds for ordered dithering */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
  (value) => (value + 0.5) / 16,
);

function quantize(value: number, levels: number, threshold: number): number {
  return Math.min(
    levels - 1,
    Math.floor((value * (levels - 1)) / 255 + threshold),
  );
}

/** A palette index as a sixel color definition (`#index;2;r;g;b` in percent) */
function sixel_color(index: number): string {
  const r = Math.floor(index / (GREEN_LEVELS * BLUE_LEVELS));
  const g = Math.floor(index / BLUE_LEVELS) % GREEN_LEVELS;
  const b = index % BLUE_LEVELS;
  const percent = (level: number, levels: number) =>
    Math.round((level / (levels - 1)) * 100);
  return `#${index};2;${percent(r, RED_LEVELS)};${percent(g, GREEN_LEVELS)};${percent(b, BLUE_LEVELS)}`;
}

/**
 * Sixel image: drawn at the cursor at exactly `width`×`height` pixels.
 * Pixels that are mostly transparent are left out, so the cell background
 * shows through.
 */
export function sixelImage(
  pixels: Uint8Array,
  width: number,
  height: number,
): string {
  // palette index of every pixel
  const indexes = new Uint8Array(width * height);
  const used = new Uint8Array(256);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = i * 4;
      if (pixels[p + 3] < 128) {
        indexes[i] = TRANSPARENT;
        continue;
      }
      const threshold = BAYER[(y & 3) * 4 + (x & 3)];
      const r = quantize(pixels[p], RED_LEVELS, threshold);
      const g = quantize(pixels[p + 1], GREEN_LEVELS, threshold);
      const b = quantize(pixels[p + 2], BLUE_LEVELS, threshold);
      const index = (r * GREEN_LEVELS + g) * BLUE_LEVELS + b;
      indexes[i] = index;
      used[index] = 1;
    }
  }

  // P2 = 1: pixels that no color is drawn on stay transparent
  const parts: string[] = [`\x1bP0;1;0q"1;1;${width};${height}`];
  for (let index = 0; index < TRANSPARENT; index++)
    if (used[index]) parts.push(sixel_color(index));

  // each band is 6 pixel rows; for every color in the band, one line of
  // sixel characters says which of the 6 pixels have that color
  const bits = new Uint8Array(TRANSPARENT * width);
  const in_band = new Uint8Array(TRANSPARENT);
  const band_colors: number[] = [];
  for (let top = 0; top < height; top += 6) {
    band_colors.length = 0;
    const rows = Math.min(6, height - top);
    for (let r = 0; r < rows; r++) {
      const line = (top + r) * width;
      for (let x = 0; x < width; x++) {
        const index = indexes[line + x];
        if (index === TRANSPARENT) continue;
        if (!in_band[index]) {
          in_band[index] = 1;
          band_colors.push(index);
        }
        bits[index * width + x] |= 1 << r;
      }
    }
    for (let k = 0; k < band_colors.length; k++) {
      const index = band_colors[k];
      parts.push(`#${index}`, sixel_row(bits, index * width, width));
      if (k < band_colors.length - 1) parts.push("$");
      bits.fill(0, index * width, (index + 1) * width);
      in_band[index] = 0;
    }
    if (top + 6 < height) parts.push("-");
  }
  parts.push("\x1b\\");
  return parts.join("");
}

/** One color's line of a band, with runs written as `!count char` */
function sixel_row(bits: Uint8Array, start: number, width: number): string {
  // trailing empty sixels can be left out
  let end = width;
  while (end > 0 && bits[start + end - 1] === 0) end--;
  let out = "";
  let x = 0;
  while (x < end) {
    const value = bits[start + x];
    let run = 1;
    while (x + run < end && bits[start + x + run] === value) run++;
    const char = String.fromCharCode(63 + value);
    out += run > 3 ? `!${run}${char}` : char.repeat(run);
    x += run;
  }
  return out;
}
