#!/usr/bin/env bun
/**
 * Images and 3D in the terminal.
 *
 *   bun start [image or folder ...]
 *
 * Without arguments, it shows the Mandelbrot set and the sample images in
 * tests/fixtures/images. Press n and p to switch between images.
 */
import { stat } from "fs/promises";
import { basename, join } from "path";
import { render } from "mudui";
import App from "./App.svelte";
import { mandelbrot } from "./mandelbrot.ts";

const SAMPLES = join(import.meta.dir, "../../../tests/fixtures/images");
const IMAGE_FILES = new Bun.Glob(
  "*.{png,jpg,jpeg,webp,gif,bmp,tif,tiff,avif,heic,heif}",
);

/** The image files in a folder, in name order */
async function imagesIn(folder: string): Promise<string[]> {
  const names = await Array.fromAsync(IMAGE_FILES.scan({ cwd: folder }));
  return names.sort().map((name) => join(folder, name));
}

async function expand(path: string): Promise<string[]> {
  const info = await stat(path).catch(() => null);
  return info?.isDirectory() ? imagesIn(path) : [path];
}

const paths = process.argv.slice(2);
const images = paths.length
  ? (await Promise.all(paths.map(expand))).flat()
  : [
      { name: "Mandelbrot set", src: mandelbrot(480, 320) },
      ...(await imagesIn(SAMPLES)),
    ];

if (images.length === 0) {
  console.error(
    `No images found in ${paths.join(", ")}. Pass image files, or folders that hold PNG, JPEG, WebP, GIF, BMP, TIFF, AVIF or HEIC files.`,
  );
  process.exit(1);
}

const app = render(App, {
  // no cap here: the 3D view's frame rate (the r key) sets the pace
  fps: Infinity,
  props: {
    images: images.map((image) =>
      typeof image === "string" ? { name: basename(image), src: image } : image,
    ),
  },
});
await app.waitUntilExit();
