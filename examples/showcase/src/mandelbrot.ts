import type { RgbaImage } from "mudui";

/** The Mandelbrot set, colored by how fast each point escapes */
export function mandelbrot(width: number, height: number): RgbaImage {
  const pixels = new Uint8Array(width * height * 4);
  const limit = 64;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cr = -2.2 + (x / width) * 3;
      const ci = -1 + (y / height) * 2;
      let zr = 0;
      let zi = 0;
      let n = 0;
      while (n < limit && zr * zr + zi * zi < 4) {
        [zr, zi] = [zr * zr - zi * zi + cr, 2 * zr * zi + ci];
        n++;
      }
      const t = n / limit;
      const i = (y * width + x) * 4;
      pixels[i] = n === limit ? 0 : 255 * Math.sqrt(t);
      pixels[i + 1] = n === limit ? 0 : 255 * t * t;
      pixels[i + 2] = n === limit ? 0 : 128 + 127 * Math.sin(t * 6);
      pixels[i + 3] = 255;
    }
  }
  return { width, height, pixels };
}
