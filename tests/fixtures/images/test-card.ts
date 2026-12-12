/**
 * Draws the test card that the sample images in this folder are made from.
 *
 * The card has things that show problems quickly: colour bars and a gray ramp
 * (wrong colours or gamma), a shaded ball on a soft gradient (banding, edges),
 * a zone plate (rings that get finer towards the corners; resampling shows
 * them as moiré) and one- and two-pixel stripes (blurring and aliasing).
 */
import type { Pixels } from "../../../src/lib/internal/png.ts";

type Rgb = [number, number, number];

/** Width and height of the sample images. Both are multiples of 16, which keeps HEVC and AV1 encoders from padding. */
export const CARD_WIDTH = 384;
export const CARD_HEIGHT = 256;

const BARS: Rgb[] = [
  [255, 255, 255],
  [255, 255, 0],
  [0, 255, 255],
  [0, 255, 0],
  [255, 0, 255],
  [255, 0, 0],
  [0, 0, 255],
  [0, 0, 0],
];

/**
 * Draws the card. With `transparent`, the corners are cut round and the gray
 * ramp at the bottom fades from fully transparent on the left to opaque on
 * the right.
 */
export function drawTestCard(
  width = CARD_WIDTH,
  height = CARD_HEIGHT,
  transparent = false,
): Pixels {
  const pixels = new Uint8Array(width * height * 4);
  const band = Math.round(height / 8);
  const ramp_top = height - band;
  const split = Math.round((width * 5) / 8);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let colour: Rgb;
      if (y < band) colour = BARS[Math.floor((x * BARS.length) / width)];
      else if (y >= ramp_top) colour = gray(Math.floor((x * 16) / width) * 17);
      else if (x < split)
        colour = ball_scene(x, y - band, split, ramp_top - band);
      else colour = detail(x - split, y - band, width - split, ramp_top - band);

      let alpha = 255;
      if (transparent) {
        alpha = Math.round(rounded_corners(x, y, width, height, 40) * 255);
        if (y >= ramp_top) alpha = Math.round((alpha * x) / (width - 1));
      }

      const at = (y * width + x) * 4;
      pixels[at] = colour[0];
      pixels[at + 1] = colour[1];
      pixels[at + 2] = colour[2];
      pixels[at + 3] = alpha;
    }
  }
  return { width, height, pixels };
}

const gray = (value: number): Rgb => [value, value, value];

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** A sky that turns warm towards the horizon, grass below, and a lit red ball. */
function ball_scene(x: number, y: number, width: number, height: number): Rgb {
  const horizon = height * 0.68;
  const background =
    y < horizon
      ? mix([40, 90, 200], [250, 190, 140], y / horizon)
      : mix([70, 140, 60], [30, 70, 30], (y - horizon) / (height - horizon));

  const radius = height * 0.34;
  const dx = (x + 0.5 - width / 2) / radius;
  const dy = (y + 0.5 - height * 0.46) / radius;
  const distance = Math.hypot(dx, dy);
  // how much of this pixel the ball covers, for a smooth edge
  const coverage = clamp01((1 - distance) * radius + 0.5);
  if (coverage === 0) return background;

  const nz = Math.sqrt(Math.max(0, 1 - Math.min(1, distance) ** 2));
  const light = [-0.5, -0.6, 0.62];
  const diffuse = Math.max(0, dx * light[0] + dy * light[1] + nz * light[2]);
  // Blinn-Phong highlight, with the viewer looking straight down -z
  const half = normalize([light[0], light[1], light[2] + 1]);
  const specular =
    Math.max(0, dx * half[0] + dy * half[1] + nz * half[2]) ** 40;
  const shade = 0.15 + 0.85 * diffuse;
  const ball: Rgb = [
    Math.min(255, Math.round(220 * shade + 255 * specular)),
    Math.min(255, Math.round(60 * shade + 255 * specular)),
    Math.min(255, Math.round(50 * shade + 255 * specular)),
  ];
  return mix(background, ball, coverage);
}

function normalize(v: number[]): number[] {
  const length = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / length, v[1] / length, v[2] / length];
}

/** A zone plate on top, and stripes of different widths below it. */
function detail(x: number, y: number, width: number, height: number): Rgb {
  const plate_height = Math.round(height / 2);
  if (y < plate_height) {
    // the rings get finer away from the centre, reaching one ring per two
    // pixels (the finest a pixel grid can show) at the farthest corner
    const cx = x + 0.5 - width / 2;
    const cy = y + 0.5 - plate_height / 2;
    const farthest = Math.hypot(width / 2, plate_height / 2);
    const phase = (Math.PI * (cx * cx + cy * cy)) / (2 * farthest);
    return gray(Math.round(127.5 + 127.5 * Math.cos(phase)));
  }

  const row = y - plate_height;
  const section = Math.floor((x * 4) / width);
  let on: boolean;
  if (section === 0) on = x % 2 === 0;
  else if (section === 1) on = Math.floor(x / 2) % 2 === 0;
  else if (section === 2) on = row % 2 === 0;
  else on = (Math.floor(x / 4) + Math.floor(row / 4)) % 2 === 0;
  return on ? [240, 240, 240] : [20, 20, 20];
}

/** 1 inside a rectangle with round corners, 0 outside, smooth over one pixel. */
function rounded_corners(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): number {
  const px = x + 0.5;
  const py = y + 0.5;
  const cx = Math.min(Math.max(px, radius), width - radius);
  const cy = Math.min(Math.max(py, radius), height - radius);
  return clamp01(radius - Math.hypot(px - cx, py - cy) + 0.5);
}
