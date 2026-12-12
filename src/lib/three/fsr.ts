/**
 * AMD FidelityFX Super Resolution 1 (FSR 1), ported to run on the CPU.
 *
 * FSR 1 upscales a frame in two passes:
 *
 * - **EASU** (Edge Adaptive Spatial Upsampling) finds the direction of the
 *   edges around each pixel and stretches a Lanczos-like filter along them,
 *   so edges stay sharp instead of turning blocky or blurry.
 * - **RCAS** (Robust Contrast Adaptive Sharpening) sharpens the result,
 *   limited by the local contrast so it doesn't ring or amplify noise.
 *
 * This follows `ffx_fsr1.h` from AMD's FidelityFX-FSR repository, minus the
 * GPU-specific packing and approximations. Both passes work on sRGB values,
 * as FSR expects ("perceptual space").
 *
 * The original is:
 *
 * Copyright (c) 2021 Advanced Micro Devices, Inc. All rights reserved.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
import type { RgbaImage } from "../renderer/image.js";

export interface FsrOptions {
  /**
   * How much RCAS sharpens, in "stops": 0 is the sharpest, each step of 1
   * halves the effect, and 2 is barely sharpened (default 0.2, AMD's
   * recommendation)
   */
  sharpness?: number;
}

/** An image as separate float channels, 0 to 1 */
interface Planes {
  width: number;
  height: number;
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
  a: Float32Array;
}

function to_planes(image: RgbaImage): Planes {
  const size = image.width * image.height;
  const planes: Planes = {
    width: image.width,
    height: image.height,
    r: new Float32Array(size),
    g: new Float32Array(size),
    b: new Float32Array(size),
    a: new Float32Array(size),
  };
  const pixels = image.pixels;
  for (let i = 0; i < size; i++) {
    planes.r[i] = pixels[i * 4] / 255;
    planes.g[i] = pixels[i * 4 + 1] / 255;
    planes.b[i] = pixels[i * 4 + 2] / 255;
    planes.a[i] = pixels[i * 4 + 3] / 255;
  }
  return planes;
}

function to_image(planes: Planes): RgbaImage {
  const size = planes.width * planes.height;
  const pixels = new Uint8Array(size * 4);
  for (let i = 0; i < size; i++) {
    pixels[i * 4] = byte(planes.r[i]);
    pixels[i * 4 + 1] = byte(planes.g[i]);
    pixels[i * 4 + 2] = byte(planes.b[i]);
    pixels[i * 4 + 3] = byte(planes.a[i]);
  }
  return { width: planes.width, height: planes.height, pixels };
}

function byte(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 255 : (value * 255 + 0.5) | 0;
}

function saturate(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Upscales an image with FSR 1: EASU to `width`×`height`, then RCAS
 * sharpening. Works for downscaling too, but that isn't what it's for.
 */
export function fsrUpscale(
  image: RgbaImage,
  width: number,
  height: number,
  options: FsrOptions = {},
): RgbaImage {
  const upscaled = easu(
    to_planes(image),
    Math.max(1, Math.round(width)),
    Math.max(1, Math.round(height)),
  );
  return to_image(rcas(upscaled, options.sharpness ?? 0.2));
}

/** Only the EASU pass of FSR 1: edge-adaptive upscaling without sharpening */
export function easuUpscale(
  image: RgbaImage,
  width: number,
  height: number,
): RgbaImage {
  return to_image(
    easu(
      to_planes(image),
      Math.max(1, Math.round(width)),
      Math.max(1, Math.round(height)),
    ),
  );
}

/** Only the RCAS pass of FSR 1: contrast-adaptive sharpening */
export function rcasSharpen(image: RgbaImage, sharpness = 0.2): RgbaImage {
  return to_image(rcas(to_planes(image), sharpness));
}

// The 12 pixels EASU reads around the output position, relative to the
// pixel `f` that is up and to the left of it:
//
//      b c
//    e f g h
//    i j k l
//      n o
//
// in this order: b c e f g h i j k l n o
const TAP_X = [0, 1, -1, 0, 1, 2, -1, 0, 1, 2, 0, 1];
const TAP_Y = [-1, -1, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2];
const B = 0,
  C = 1,
  E = 2,
  F = 3,
  G = 4,
  H = 5,
  I = 6,
  J = 7,
  K = 8,
  L = 9,
  N = 10,
  O = 11;

/** EASU's running sums for the edge direction and length */
const edge = { x: 0, y: 0, length: 0 };

/**
 * Adds one of the four pixels around the output position to the edge
 * direction and length, from the luma of the pixel (`c`) and its neighbours:
 *
 *        a
 *      b c d
 *        e
 */
function easu_edge(
  w: number,
  a: number,
  b: number,
  c: number,
  d: number,
  e: number,
) {
  const dc = d - c;
  const cb = c - b;
  const max_x = Math.max(Math.abs(dc), Math.abs(cb));
  const diff_x = d - b;
  edge.x += diff_x * w;
  const len_x = max_x > 0 ? saturate(Math.abs(diff_x) / max_x) : 0;
  edge.length += len_x * len_x * w;

  const ec = e - c;
  const ca = c - a;
  const max_y = Math.max(Math.abs(ec), Math.abs(ca));
  const diff_y = e - a;
  edge.y += diff_y * w;
  const len_y = max_y > 0 ? saturate(Math.abs(diff_y) / max_y) : 0;
  edge.length += len_y * len_y * w;
}

function easu(src: Planes, width: number, height: number): Planes {
  const out: Planes = {
    width,
    height,
    r: new Float32Array(width * height),
    g: new Float32Array(width * height),
    b: new Float32Array(width * height),
    a: new Float32Array(width * height),
  };
  const sw = src.width;
  const sh = src.height;
  const scale_x = sw / width;
  const scale_y = sh / height;
  const { r: sr, g: sg, b: sb, a: sa } = src;

  // FSR's cheap luma: red and blue count half as much as green
  const luma = new Float32Array(sw * sh);
  for (let i = 0; i < luma.length; i++)
    luma[i] = sb[i] * 0.5 + (sr[i] * 0.5 + sg[i]);

  const index = new Int32Array(12);
  const l = new Float64Array(12);

  for (let oy = 0; oy < height; oy++) {
    const ppy = (oy + 0.5) * scale_y - 0.5;
    const fy = Math.floor(ppy);
    const y = ppy - fy;
    for (let ox = 0; ox < width; ox++) {
      const ppx = (ox + 0.5) * scale_x - 0.5;
      const fx = Math.floor(ppx);
      const x = ppx - fx;

      for (let k = 0; k < 12; k++) {
        const tx = fx + TAP_X[k];
        const ty = fy + TAP_Y[k];
        const i =
          (ty < 0 ? 0 : ty >= sh ? sh - 1 : ty) * sw +
          (tx < 0 ? 0 : tx >= sw ? sw - 1 : tx);
        index[k] = i;
        l[k] = luma[i];
      }

      // the edge direction and how strong it is, from the four pixels
      // around the output position, weighted bilinearly
      edge.x = 0;
      edge.y = 0;
      edge.length = 0;
      easu_edge((1 - x) * (1 - y), l[B], l[E], l[F], l[G], l[J]);
      easu_edge(x * (1 - y), l[C], l[F], l[G], l[H], l[K]);
      easu_edge((1 - x) * y, l[F], l[I], l[J], l[K], l[N]);
      easu_edge(x * y, l[G], l[J], l[K], l[L], l[O]);

      // normalize the direction (no edge: use the x axis)
      let dir_x = edge.x;
      let dir_y = edge.y;
      const dir2 = dir_x * dir_x + dir_y * dir_y;
      if (dir2 < 1 / 32768) {
        dir_x = 1;
      } else {
        const inverse = 1 / Math.sqrt(dir2);
        dir_x *= inverse;
        dir_y *= inverse;
      }
      let length = edge.length * 0.5;
      length *= length;
      // stretch the kernel along the edge: from 1 (axis aligned) to √2 (diagonal)
      const stretch =
        (dir_x * dir_x + dir_y * dir_y) /
        Math.max(Math.abs(dir_x), Math.abs(dir_y));
      const len2_x = 1 + (stretch - 1) * length;
      const len2_y = 1 - 0.5 * length;
      // the negative lobe: smaller (softer) where there is no edge
      const lobe = 0.5 + (1 / 4 - 0.04 - 0.5) * length;
      const clip = 1 / lobe;

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let total = 0;
      for (let k = 0; k < 12; k++) {
        const off_x = TAP_X[k] - x;
        const off_y = TAP_Y[k] - y;
        // rotate into the edge's frame, and scale
        const vx = (off_x * dir_x + off_y * dir_y) * len2_x;
        const vy = (off_x * -dir_y + off_y * dir_x) * len2_y;
        let d2 = vx * vx + vy * vy;
        if (d2 > clip) d2 = clip;
        // an approximation of Lanczos2 that is cheap to evaluate
        let wb = 0.4 * d2 - 1;
        let wa = lobe * d2 - 1;
        wb *= wb;
        wa *= wa;
        const w = (1.5625 * wb - 0.5625) * wa;
        const i = index[k];
        r += sr[i] * w;
        g += sg[i] * w;
        b += sb[i] * w;
        a += sa[i] * w;
        total += w;
      }

      // no ringing: stay within the range of the four nearest pixels
      const o = oy * width + ox;
      const f = index[F];
      const gg = index[G];
      const j = index[J];
      const kk = index[K];
      out.r[o] = clamp4(r / total, sr[f], sr[gg], sr[j], sr[kk]);
      out.g[o] = clamp4(g / total, sg[f], sg[gg], sg[j], sg[kk]);
      out.b[o] = clamp4(b / total, sb[f], sb[gg], sb[j], sb[kk]);
      out.a[o] = clamp4(a / total, sa[f], sa[gg], sa[j], sa[kk]);
    }
  }
  return out;
}

/** Clamps `value` to the range of the four others */
function clamp4(
  value: number,
  p: number,
  q: number,
  s: number,
  t: number,
): number {
  const min = Math.min(p, q, s, t);
  const max = Math.max(p, q, s, t);
  return value < min ? min : value > max ? max : value;
}

/** The strongest negative lobe RCAS uses */
const RCAS_LIMIT = 0.25 - 1 / 16;

/**
 * How far RCAS may push the ring of neighbours (`b`, `d`, `f`, `h`) before
 * the result would clip below 0 or above 1. Negative: a sharpening lobe.
 */
function rcas_limit(b: number, d: number, f: number, h: number): number {
  const min = Math.min(b, d, f, h);
  const max = Math.max(b, d, f, h);
  const hit_min = max > 0 ? min / (4 * max) : 0;
  const denominator = 4 * min - 4;
  const hit_max = denominator !== 0 ? (1 - max) / denominator : 0;
  return Math.max(-hit_min, hit_max);
}

function rcas(src: Planes, sharpness: number): Planes {
  const { width, height } = src;
  const out: Planes = {
    width,
    height,
    r: new Float32Array(width * height),
    g: new Float32Array(width * height),
    b: new Float32Array(width * height),
    a: src.a.slice(),
  };
  const strength = Math.pow(2, -Math.max(0, sharpness));
  const { r: sr, g: sg, b: sb } = src;

  for (let y = 0; y < height; y++) {
    const up = Math.max(0, y - 1) * width;
    const row = y * width;
    const down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      //    b
      //  d e f
      //    h
      const ib = up + x;
      const id = row + Math.max(0, x - 1);
      const ie = row + x;
      const iff = row + Math.min(width - 1, x + 1);
      const ih = down + x;

      // the channel closest to clipping limits the lobe for all three
      let lobe = Math.max(
        rcas_limit(sr[ib], sr[id], sr[iff], sr[ih]),
        rcas_limit(sg[ib], sg[id], sg[iff], sg[ih]),
        rcas_limit(sb[ib], sb[id], sb[iff], sb[ih]),
      );
      lobe = Math.max(-RCAS_LIMIT, Math.min(lobe, 0)) * strength;
      const scale = 1 / (4 * lobe + 1);
      out.r[ie] = saturate(
        (lobe * (sr[ib] + sr[id] + sr[iff] + sr[ih]) + sr[ie]) * scale,
      );
      out.g[ie] = saturate(
        (lobe * (sg[ib] + sg[id] + sg[iff] + sg[ih]) + sg[ie]) * scale,
      );
      out.b[ie] = saturate(
        (lobe * (sb[ib] + sb[id] + sb[iff] + sb[ih]) + sb[ie]) * scale,
      );
    }
  }
  return out;
}
