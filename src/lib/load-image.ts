/**
 * Reads image files into raw pixels for `<bitmap>` and the `Image` component.
 */
import { fileURLToPath } from "url";
import { decodePng } from "./internal/png.js";
import { isRgbaImage, type RgbaImage } from "./renderer/image.js";

/**
 * Where an image comes from: a file path, an `http(s)` or `file` URL, the
 * bytes of an image file, or pixels that are already decoded.
 */
export type ImageSource =
  string | URL | Uint8Array | ArrayBuffer | Blob | RgbaImage;

export interface LoadImageOptions {
  /**
   * The largest width or height to keep, in pixels (default 2048). Bigger
   * images are scaled down while loading, keeping their shape. A terminal
   * rarely shows more pixels than that, and smaller images are faster to
   * draw.
   */
  maxSize?: number;
}

/**
 * Reads an image into raw RGBA pixels, ready for `<bitmap src={...}>`.
 * Reads PNG, JPEG, WebP, BMP and GIF files (only the first frame of an
 * animation), plus HEIC, AVIF and TIFF on macOS and Windows. Decoding uses
 * `Bun.Image` and runs off the main thread.
 *
 * ```ts
 * const photo = await loadImage("assets/photo.jpg");
 * ```
 */
export async function loadImage(
  source: ImageSource,
  options: LoadImageOptions = {},
): Promise<RgbaImage> {
  if (isRgbaImage(source)) return source;
  const max_size = Math.max(1, Math.floor(options.maxSize ?? 2048));
  const name = describe(source);

  let input: string | Uint8Array | ArrayBuffer | Blob;
  if (
    source instanceof URL ||
    (typeof source === "string" && /^https?:\/\//i.test(source))
  ) {
    const url = source instanceof URL ? source : new URL(source);
    if (url.protocol === "file:") input = await read_file(fileURLToPath(url));
    else input = await download(url);
  } else if (typeof source === "string") {
    input = await read_file(source);
  } else {
    input = source;
  }

  let png: Uint8Array;
  try {
    png = await new Bun.Image(input)
      .resize(max_size, max_size, { fit: "inside", withoutEnlargement: true })
      .png({ compressionLevel: 0 })
      .bytes();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not read ${name}: ${reason}. mudui reads PNG, JPEG, WebP, BMP and GIF images (and HEIC, AVIF and TIFF on macOS and Windows).`,
      { cause: error },
    );
  }
  return decodePng(png, name);
}

async function read_file(path: string): Promise<Uint8Array> {
  const file = Bun.file(path);
  if (!(await file.exists()))
    throw new Error(
      `The image "${path}" does not exist. Pass a path relative to the current directory, or an absolute one.`,
    );
  return file.bytes();
}

async function download(url: URL): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(url);
  } catch (error) {
    throw new Error(
      `Could not download the image ${url}: ${error instanceof Error ? error.message : error}`,
      {
        cause: error,
      },
    );
  }
  if (!response.ok)
    throw new Error(
      `Could not download the image ${url}: the server answered ${response.status} ${response.statusText}.`,
    );
  return new Uint8Array(await response.arrayBuffer());
}

function describe(source: ImageSource): string {
  if (typeof source === "string") return `the image "${source}"`;
  if (source instanceof URL) return `the image ${source}`;
  return "the image";
}
