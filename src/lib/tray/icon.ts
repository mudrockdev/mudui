import { deflateSync, inflateSync } from "zlib";
import type { TrayIcon, TrayImage } from "./types.js";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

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

/**
 * Decodes a PNG file into RGBA pixels. Supports every colour type and bit
 * depth, but not interlaced files, which are rare for icons.
 */
export function decodePng(bytes: Uint8Array, name = "the PNG"): TrayImage {
  if (!PNG_SIGNATURE.every((byte, i) => bytes[i] === byte))
    throw new Error(`${capitalize(name)} is not a PNG file.`);

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let bit_depth = 0;
  let colour_type = 0;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const data: Uint8Array[] = [];

  for (let pos = 8; pos + 8 <= bytes.length;) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const chunk = bytes.subarray(pos + 8, pos + 8 + length);
    pos += 12 + length; // length, type, data and checksum

    if (type === "IHDR") {
      const header = new DataView(
        chunk.buffer,
        chunk.byteOffset,
        chunk.byteLength,
      );
      width = header.getUint32(0);
      height = header.getUint32(4);
      bit_depth = chunk[8]!;
      colour_type = chunk[9]!;
      if (chunk[12] !== 0)
        throw new Error(
          `${capitalize(name)} is interlaced, which tray icons don't support. Save it again without interlacing.`,
        );
    } else if (type === "PLTE") palette = chunk;
    else if (type === "tRNS") transparency = chunk;
    else if (type === "IDAT") data.push(chunk);
    else if (type === "IEND") break;
  }

  if (!width || !height || data.length === 0)
    throw new Error(`${capitalize(name)} is not a complete PNG file.`);

  // the image data is one zlib stream, split over the IDAT chunks
  const raw = new Uint8Array(inflateSync(Buffer.concat(data)));

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour_type];
  if (!channels)
    throw new Error(
      `${capitalize(name)} has an unknown colour type (${colour_type}).`,
    );
  const bits_per_pixel = channels * bit_depth;
  const row_bytes = Math.ceil((width * bits_per_pixel) / 8);
  // filters compare each byte with the matching byte of the previous pixel
  const filter_step = Math.max(1, bits_per_pixel / 8);
  const rows = unfilter(raw, height, row_bytes, filter_step);

  const pixels = new Uint8Array(width * height * 4);
  const max = (1 << bit_depth) - 1;
  // reads sample `index` of a row, scaled to 0-255
  const sample = (row: Uint8Array, index: number): number => {
    if (bit_depth === 8) return row[index]!;
    if (bit_depth === 16) return row[index * 2]!; // keep the high byte
    const bit = index * bit_depth;
    const value = (row[bit >> 3]! >> (8 - bit_depth - (bit & 7))) & max;
    return Math.round((value * 255) / max);
  };
  // reads sample `index` of a row unscaled, for palette indexes and colour keys
  const raw_sample = (row: Uint8Array, index: number): number => {
    if (bit_depth === 8) return row[index]!;
    if (bit_depth === 16) return (row[index * 2]! << 8) | row[index * 2 + 1]!;
    const bit = index * bit_depth;
    return (row[bit >> 3]! >> (8 - bit_depth - (bit & 7))) & max;
  };
  // the tRNS chunk of grey and RGB images names one fully transparent colour
  const key = (i: number) =>
    transparency && transparency.length >= (i + 1) * 2
      ? (transparency[i * 2]! << 8) | transparency[i * 2 + 1]!
      : -1;

  for (let y = 0; y < height; y++) {
    const row = rows[y]!;
    for (let x = 0; x < width; x++) {
      const out = (y * width + x) * 4;
      let r: number, g: number, b: number;
      let a = 255;
      if (colour_type === 3) {
        if (!palette)
          throw new Error(`${capitalize(name)} is missing its palette.`);
        const index = raw_sample(row, x);
        r = palette[index * 3] ?? 0;
        g = palette[index * 3 + 1] ?? 0;
        b = palette[index * 3 + 2] ?? 0;
        a = transparency?.[index] ?? 255;
      } else if (colour_type === 0 || colour_type === 4) {
        r = g = b = sample(row, x * channels);
        if (colour_type === 4) a = sample(row, x * channels + 1);
        else if (raw_sample(row, x) === key(0)) a = 0;
      } else {
        r = sample(row, x * channels);
        g = sample(row, x * channels + 1);
        b = sample(row, x * channels + 2);
        if (colour_type === 6) a = sample(row, x * channels + 3);
        else if (
          raw_sample(row, x * 3) === key(0) &&
          raw_sample(row, x * 3 + 1) === key(1) &&
          raw_sample(row, x * 3 + 2) === key(2)
        )
          a = 0;
      }
      pixels[out] = r;
      pixels[out + 1] = g;
      pixels[out + 2] = b;
      pixels[out + 3] = a;
    }
  }

  return { width, height, pixels };
}

/** Undoes the per-row PNG filters and returns the plain rows. */
function unfilter(
  raw: Uint8Array,
  height: number,
  row_bytes: number,
  step: number,
): Uint8Array[] {
  const rows: Uint8Array[] = [];
  let previous = new Uint8Array(row_bytes);
  for (let y = 0; y < height; y++) {
    const start = y * (row_bytes + 1);
    const filter = raw[start];
    const row = raw.slice(start + 1, start + 1 + row_bytes);
    for (let i = 0; i < row_bytes; i++) {
      const left = i >= step ? row[i - step]! : 0;
      const up = previous[i]!;
      const up_left = i >= step ? previous[i - step]! : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) add = paeth(left, up, up_left);
      row[i] = (row[i]! + add) & 0xff;
    }
    rows.push(row);
    previous = row;
  }
  return rows;
}

function paeth(left: number, up: number, up_left: number): number {
  const estimate = left + up - up_left;
  const to_left = Math.abs(estimate - left);
  const to_up = Math.abs(estimate - up);
  const to_up_left = Math.abs(estimate - up_left);
  if (to_left <= to_up && to_left <= to_up_left) return left;
  if (to_up <= to_up_left) return up;
  return up_left;
}

/** Encodes RGBA pixels as a PNG file (macOS loads icons from PNG data). */
export function encodePng(image: TrayImage): Uint8Array {
  const { width, height, pixels } = image;
  const row_bytes = width * 4;
  // every row starts with filter type 0: no filter
  const raw = new Uint8Array(height * (row_bytes + 1));
  for (let y = 0; y < height; y++)
    raw.set(
      pixels.subarray(y * row_bytes, (y + 1) * row_bytes),
      y * (row_bytes + 1) + 1,
    );

  const header = new Uint8Array(13);
  const header_view = new DataView(header.buffer);
  header_view.setUint32(0, width);
  header_view.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 6; // colour type: RGBA

  // Bun.deflateSync writes raw deflate data, PNG needs zlib's wrapper
  return concat([
    new Uint8Array(PNG_SIGNATURE),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(deflateSync(raw))),
    chunk("IEND", new Uint8Array(0)),
  ]);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  // the checksum covers the type and the data
  view.setUint32(
    8 + data.length,
    Bun.hash.crc32(out.subarray(4, 8 + data.length)),
  );
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
