import { decodePng } from "../internal/png.js";
import type { TrayIcon, TrayImage } from "./types.js";

export { decodePng, encodePng } from "../internal/png.js";

/** Reads a {@link TrayIcon} into raw RGBA pixels. */
export async function loadIcon(icon: TrayIcon): Promise<TrayImage> {
  if (typeof icon === "string") {
    const file = Bun.file(icon);
    if (!(await file.exists()))
      throw new Error(
        `The tray icon "${icon}" does not exist. Pass the path to a PNG file, relative to the current directory or absolute.`,
      );
    return decodePng(await file.bytes(), icon);
  }
  if (icon instanceof Uint8Array) return decodePng(icon, "the tray icon");
  checkImage(icon);
  return icon;
}

function checkImage(image: TrayImage): void {
  const { width, height, pixels } = image;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1
  )
    throw new Error(
      `A tray image needs a whole, positive width and height, but got ${width}×${height}.`,
    );
  if (pixels.length !== width * height * 4)
    throw new Error(
      `A ${width}×${height} tray image needs ${width * height * 4} bytes of pixels (4 per pixel: red, green, blue, alpha), but got ${pixels.length}.`,
    );
}
