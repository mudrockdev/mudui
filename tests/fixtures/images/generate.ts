/**
 * Writes the sample images in this folder: the same test card in every format
 * that `loadImage` can read, plus two with transparency.
 *
 *   bun tests/fixtures/images/generate.ts
 *
 * PNG, JPEG and WebP are written by mudui and `Bun.Image`. The other formats
 * need outside tools, and a format is skipped (keeping the file already here)
 * when its tool is missing:
 *
 * - GIF, BMP and TIFF: ImageMagick (`magick`)
 * - AVIF: `Bun.Image` where the system has an AV1 encoder (macOS, Windows),
 *   otherwise ffmpeg with libaom
 * - HEIC: `Bun.Image` where the system has an HEVC encoder, otherwise ffmpeg
 *   with libx265 or a VA-API graphics card (`hevc_vaapi`), plus the small
 *   HEIF writer in `heif.ts`
 */
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { encodePng } from "../../../src/lib/internal/png.ts";
import { heicFromHevc } from "./heif.ts";
import { drawTestCard } from "./test-card.ts";

/** BT.709 primaries and matrix with the sRGB transfer curve */
const SRGB_TAGS = [
  "-color_primaries",
  "bt709",
  "-color_trc",
  "iec61966-2-1",
  "-colorspace",
  "bt709",
];

const folder = import.meta.dir;
const scratch = await mkdtemp(join(tmpdir(), "mudui-samples-"));
const at = (name: string) => join(folder, name);

const card_png = encodePng(drawTestCard(), 9);
const transparent_png = encodePng(drawTestCard(undefined, undefined, true), 9);
const card_path = join(scratch, "card.png");
await Bun.write(card_path, card_png);

const written: string[] = [];
const skipped: string[] = [];

async function make(name: string, write: () => Promise<Uint8Array>) {
  try {
    const bytes = await write();
    await Bun.write(at(name), bytes);
    written.push(`${name} (${(bytes.length / 1024).toFixed(1)} KB)`);
  } catch (error) {
    skipped.push(`${name}: ${error instanceof Error ? error.message : error}`);
  }
}

try {
  await make("sample.png", async () => card_png);
  await make("sample.jpg", () =>
    new Bun.Image(card_png).jpeg({ quality: 85 }).bytes(),
  );
  await make("sample.webp", () =>
    new Bun.Image(card_png).webp({ quality: 85 }).bytes(),
  );
  await make("sample.gif", () => magick("GIF"));
  // BMP3 is the plain Windows 3 header that every reader understands
  await make("sample.bmp", () => magick("BMP3"));
  await make("sample.tiff", () => magick("TIFF", ["-compress", "zip"]));
  await make("sample.avif", avif);
  await make("sample.heic", heic);
  await make("transparent.png", async () => transparent_png);
  await make("transparent.webp", () =>
    new Bun.Image(transparent_png).webp({ quality: 90 }).bytes(),
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}

console.log(`Wrote ${written.length} images to ${folder}:`);
for (const line of written) console.log(`  ${line}`);
if (skipped.length) {
  console.log(`\nSkipped ${skipped.length} (the files already here are kept):`);
  for (const line of skipped) console.log(`  ${line}`);
}

// ── encoders ─────────────────────────────────────────────────────────────────

/** Converts the card with ImageMagick into `format` (its name for the format). */
async function magick(format: string, options: string[] = []) {
  const output = join(scratch, `card.${format.toLowerCase()}`);
  await run(["magick", card_path, ...options, `${format}:${output}`]);
  return Bun.file(output).bytes();
}

async function avif(): Promise<Uint8Array> {
  const native = await try_bun_image("avif");
  if (native) return native;
  const output = join(scratch, "card.avif");
  await run([
    ...ffmpeg_input(),
    "-vf",
    "scale=out_color_matrix=bt709:out_range=pc,format=yuv420p",
    "-c:v",
    "libaom-av1",
    "-still-picture",
    "1",
    "-crf",
    "28",
    "-cpu-used",
    "4",
    ...SRGB_TAGS,
    "-color_range",
    "pc",
    "-frames:v",
    "1",
    output,
  ]);
  return Bun.file(output).bytes();
}

async function heic(): Promise<Uint8Array> {
  const native = await try_bun_image("heic");
  if (native) return native;

  const encoders = await run(["ffmpeg", "-hide_banner", "-encoders"]);
  const output = join(scratch, "card.hevc");
  // limited range (16-235), the usual choice for HEVC pictures
  const convert = "scale=out_color_matrix=bt709:out_range=tv";
  let encoder: string[];
  if (/\blibx265\b/.test(encoders)) {
    encoder = [
      "-vf",
      `${convert},format=yuv420p`,
      "-c:v",
      "libx265",
      "-x265-params",
      "log-level=error",
      "-crf",
      "24",
    ];
  } else if (/\bhevc_vaapi\b/.test(encoders)) {
    const device = process.env.MUDUI_VAAPI_DEVICE ?? "/dev/dri/renderD128";
    encoder = [
      "-vaapi_device",
      device,
      "-vf",
      `${convert},format=nv12,hwupload`,
      "-c:v",
      "hevc_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "24",
    ];
  } else {
    throw new Error(
      "needs ffmpeg with the libx265 or hevc_vaapi encoder, or Bun.Image with an HEVC encoder",
    );
  }
  await run([
    ...ffmpeg_input(),
    ...encoder,
    ...SRGB_TAGS,
    "-color_range",
    "tv",
    "-frames:v",
    "1",
    "-f",
    "hevc",
    output,
  ]);
  return heicFromHevc(await Bun.file(output).bytes(), {
    primaries: 1,
    transfer: 13,
    matrix: 1,
    fullRange: false,
  });
}

function ffmpeg_input() {
  return [
    "ffmpeg",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    card_path,
  ];
}

/** Encodes with Bun.Image, or returns null when this system has no encoder for the format. */
async function try_bun_image(format: "avif" | "heic") {
  try {
    return await new Bun.Image(card_png)[format]({ quality: 80 }).bytes();
  } catch {
    return null;
  }
}

/** Runs a command and returns what it printed; throws when it fails or is missing. */
async function run(command: string[]): Promise<string> {
  let process: ReturnType<typeof Bun.spawn>;
  try {
    process = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  } catch {
    throw new Error(`needs ${command[0]}, which is not installed`);
  }
  const [stdout, stderr, code] = await Promise.all([
    new Response(process.stdout as ReadableStream).text(),
    new Response(process.stderr as ReadableStream).text(),
    process.exited,
  ]);
  if (code !== 0)
    throw new Error(
      `${command[0]} failed: ${stderr.trim() || `exit code ${code}`}`,
    );
  return stdout;
}
