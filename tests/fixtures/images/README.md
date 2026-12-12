# Sample images

The same 384×256 test card in every format that `loadImage` reads, for tests, benchmarks and trying things out:

| File               | Format                | Reads on               |
| ------------------ | --------------------- | ---------------------- |
| `sample.png`       | PNG                   | everywhere             |
| `sample.jpg`       | JPEG                  | everywhere             |
| `sample.webp`      | WebP                  | everywhere             |
| `sample.gif`       | GIF (256 colours)     | everywhere             |
| `sample.bmp`       | BMP (24-bit)          | everywhere             |
| `sample.tiff`      | TIFF (zip compressed) | macOS and Windows only |
| `sample.avif`      | AVIF                  | macOS and Windows only |
| `sample.heic`      | HEIC                  | macOS and Windows only |
| `transparent.png`  | PNG with alpha        | everywhere             |
| `transparent.webp` | WebP with alpha       | everywhere             |

`Bun.Image` decodes HEIC, AVIF and TIFF with the operating system's codecs, and Linux has none, so on Linux `loadImage` rejects these files with an error that lists the formats it can read.

The card has colour bars and a gray ramp (to spot wrong colours or gamma), a shaded ball on a soft gradient (banding and edges), a zone plate (rings that get finer towards the corners, which turn into moiré when resampling is poor) and one- and two-pixel stripes (blur and aliasing). The transparent versions have round corners and a ramp that fades from clear to opaque.

To look at them in a terminal, run the showcase from the repository root. Without arguments it shows all of them (press `n` and `p` to switch); it also takes files and folders:

```sh
bun run showcase
bun run showcase tests/fixtures/images/sample.jpg ~/Pictures
```

`bun run bench --filter image` times decoding each of them, and drawing them with half blocks and each graphics protocol.

## Making them again

```sh
bun tests/fixtures/images/generate.ts
```

`test-card.ts` draws the card. PNG, JPEG and WebP need nothing else. GIF, BMP and TIFF need ImageMagick (`magick`). AVIF needs ffmpeg with libaom, and HEIC needs ffmpeg with libx265 or a VA-API graphics card (`hevc_vaapi`). On macOS and Windows, `Bun.Image` encodes AVIF and HEIC itself. ffmpeg can't write HEIF files, so `heif.ts` puts the HEVC picture into one. A format whose tool is missing is skipped, and the file already here stays.
