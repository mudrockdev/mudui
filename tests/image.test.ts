import { describe, expect, test } from "bun:test";
import { encodePng } from "../src/lib/internal/png.ts";
import { loadImage } from "../src/lib/load-image.ts";
import { resample, type RgbaImage } from "../src/lib/renderer/image.ts";
import { parseColor } from "../src/lib/renderer/style.ts";
import { App } from "../src/lib/runtime/app.ts";
import {
  detectImageProtocol,
  type ImageProtocol,
} from "../src/lib/runtime/graphics.ts";
import { sixelImage } from "../src/lib/runtime/image-protocols.ts";
import { InputParser } from "../src/lib/runtime/input.ts";
import { VirtualTerminal } from "../src/lib/runtime/terminal.ts";
import { renderTest } from "../src/lib/testing/index.ts";
import ImageFile from "./fixtures/ImageFile.svelte";
import ImageView from "./fixtures/ImageView.svelte";
import { drawTestCard } from "./fixtures/images/test-card.ts";

type Rgba = [number, number, number, number];

/** An image from rows of pixels */
function image(rows: Rgba[][]): RgbaImage {
  const height = rows.length;
  const width = rows[0].length;
  const pixels = new Uint8Array(width * height * 4);
  rows.flat().forEach((pixel, i) => pixels.set(pixel, i * 4));
  return { width, height, pixels };
}

/** A `width`×`height` image of one color */
function solid(width: number, height: number, color: Rgba): RgbaImage {
  return image(
    Array.from({ length: height }, () =>
      Array.from({ length: width }, () => color),
    ),
  );
}

const RED: Rgba = [255, 0, 0, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const BLUE: Rgba = [0, 0, 255, 255];
const CLEAR: Rgba = [0, 0, 0, 0];
const color = (name: string) => parseColor(name)!;

/** Renders the ImageView fixture in a virtual terminal with the given image protocol */
function view(
  props: Record<string, unknown>,
  options: {
    protocol?: ImageProtocol;
    cellSize?: { width: number; height: number } | null;
    width?: number;
    height?: number;
  } = {},
) {
  const terminal = new VirtualTerminal(
    options.width ?? 10,
    options.height ?? 6,
  );
  terminal.imageProtocol = options.protocol ?? "blocks";
  if (options.cellSize !== null)
    terminal.cellSize = options.cellSize ?? { width: 1, height: 2 };
  const app = new App(ImageView, {
    terminal,
    props: props as any,
    scheduler: "manual",
    handleErrors: false,
  });
  const take = () => {
    const out = terminal.output;
    terminal.output = "";
    return out;
  };
  return { app, terminal, take };
}

describe("half blocks", () => {
  test("each cell shows two pixels: the top one in the foreground of ▀, the bottom one behind it", () => {
    // 1px × 2px cells: a 2×4 image is 2×2 cells
    const { app } = view({
      image: image([
        [RED, GREEN],
        [GREEN, GREEN],
        [BLUE, CLEAR],
        [CLEAR, CLEAR],
      ]),
    });
    const screen = app.screen;
    expect(screen.line(0).slice(0, 2)).toBe("▀ ");
    expect(screen.styleAt(0, 0)).toMatchObject({
      fg: color("#ff0000"),
      bg: color("#00ff00"),
    });
    // two pixels of the same color: a space with that background
    expect(screen.styleAt(1, 0).bg).toBe(color("#00ff00"));
    // a transparent bottom pixel shows the background under the image
    expect(screen.line(1).slice(0, 2)).toBe("▀ ");
    expect(screen.styleAt(0, 1)).toMatchObject({
      fg: color("#0000ff"),
      bg: -1,
    });
    expect(screen.line(2)).toBe("below     ");
    app.exit();
  });

  test("a width keeps the aspect ratio, and the image keeps its own width in a column", () => {
    // cells are 1px wide and 2px tall
    const { app } = view({ image: solid(8, 4, RED), width: 4 });
    // 4 columns of 1px are 4px wide, so 4/8 * 4px = 2px tall = 1 row
    expect(app.screen.toString()).toBe("\nbelow");
    expect(app.screen.styleAt(3, 0).bg).toBe(color("#ff0000"));
    expect(app.screen.styleAt(4, 0).bg).toBe(-1);
    app.exit();
  });

  test("a height keeps the aspect ratio, and the natural size is capped by the available width", () => {
    const tall = view({ image: solid(4, 8, RED), height: 2 });
    // 2 rows are 4px tall, so the image is 2px wide: 2 columns
    expect(tall.app.screen.styleAt(1, 1).bg).toBe(color("#ff0000"));
    expect(tall.app.screen.styleAt(2, 1).bg).toBe(-1);
    tall.app.exit();

    const wide = view({ image: solid(40, 4, GREEN) });
    // 40px would be 40 columns: shrunk to the 10 available, and 1 row tall
    expect(wide.app.screen.toString()).toBe("\nbelow");
    expect(wide.app.screen.styleAt(9, 0).bg).toBe(color("#00ff00"));
    wide.app.exit();
  });

  test("with grow, an image fits into the free space instead of pushing for its own size", () => {
    // 40×40 pixels would be 40 columns and 20 rows; the column has 5 rows to spare
    const { app } = view(
      { image: solid(40, 40, RED), grow: true },
      { width: 10, height: 6 },
    );
    expect(app.screen.line(5)).toBe("below     ");
    // 5 rows of 2px are 10px, so the square image is 10 columns wide
    expect(app.screen.styleAt(9, 4).bg).toBe(color("#ff0000"));
    app.exit();
  });

  test("fit: contain centers, cover crops, fill stretches", () => {
    const halves = image([[RED, BLUE]]); // 2×1 pixels
    const box = { width: 4, height: 2 }; // 4×4 pixels

    const contain = view({ image: halves, ...box, fit: "contain" });
    // 4px wide and 2px tall: one row of the two
    expect(contain.app.screen.styleAt(0, 0).bg).toBe(color("#ff0000"));
    expect(contain.app.screen.styleAt(3, 0).bg).toBe(color("#0000ff"));
    expect(contain.app.screen.styleAt(0, 1).bg).toBe(-1);
    contain.app.exit();

    // a tall stripe, red / green / green / blue from the top: covering the
    // square box keeps its middle and cuts off the red and blue ends
    const stripe = image([[RED], [GREEN], [GREEN], [BLUE]]);
    const cover = view({ image: stripe, ...box, fit: "cover" });
    for (const [x, y] of [
      [0, 0],
      [3, 0],
      [0, 1],
      [3, 1],
    ])
      expect(cover.app.screen.styleAt(x, y).bg).toBe(color("#00ff00"));
    cover.app.exit();

    const fill = view({ image: halves, ...box, fit: "fill" });
    expect(fill.app.screen.styleAt(0, 1).bg).toBe(color("#ff0000"));
    expect(fill.app.screen.styleAt(3, 0).bg).toBe(color("#0000ff"));
    fill.app.exit();
  });
});

describe("resample", () => {
  test("shrinking averages the pixels, and transparent pixels don't darken the result", () => {
    const out = resample(
      image([
        [RED, CLEAR],
        [RED, CLEAR],
      ]),
      { x: 0, y: 0, width: 2, height: 2 },
      1,
      1,
    );
    expect([...out]).toEqual([255, 0, 0, 128]);
  });

  test("enlarging blends neighbouring pixels", () => {
    const out = resample(
      image([
        [
          [0, 0, 0, 255],
          [200, 200, 200, 255],
        ],
      ]),
      { x: 0, y: 0, width: 2, height: 1 },
      4,
      1,
    );
    const reds = [0, 1, 2, 3].map((i) => out[i * 4]);
    expect(reds[0]).toBe(0);
    expect(reds[3]).toBe(200);
    expect(reds[1]).toBeGreaterThan(0);
    expect(reds[2]).toBeLessThan(200);
  });
});

describe("graphics protocols", () => {
  const kitty_ids = (out: string) =>
    [...out.matchAll(/\x1b_Ga=T[^;]*i=(\d+)/g)].map((m) => Number(m[1]));
  const kitty_deletes = (out: string) =>
    [...out.matchAll(/\x1b_Ga=d,d=I,i=(\d+)/g)].map((m) => Number(m[1]));

  test("kitty: the image is sent once, its cells are blank, and a new image replaces the old one", () => {
    const first = solid(4, 4, RED);
    const { app, take } = view({ image: first }, { protocol: "kitty" });
    const out = take();
    expect(app.imageProtocol).toBe("kitty");
    const [id] = kitty_ids(out);
    expect(id).toBeGreaterThan(0);
    expect(out).toContain("c=4,r=2,C=1,q=2");
    // drawn at the top left corner, and the cells under it are spaces
    expect(out).toContain("\x1b[1;1H\x1b_G");
    expect(app.screen.line(0)).toBe("          ");

    // nothing changed: nothing is sent
    app.render();
    expect(take()).toBe("");

    // new pixels: sent as a new image, then the old one is deleted
    (app as any).root; // the fixture's props are fixed, so swap the attribute directly
    const bitmap = [...app.root.descendants()].find(
      (e) => e.name === "bitmap",
    )!;
    bitmap.setAttribute("src", solid(4, 4, BLUE));
    app.render();
    const swap = take();
    const [second] = kitty_ids(swap);
    expect(second).not.toBe(id);
    expect(kitty_deletes(swap)).toEqual([id]);
    expect(swap.indexOf("a=T")).toBeLessThan(swap.indexOf("a=d"));

    // exiting removes the image
    app.exit();
    expect(kitty_deletes(take())).toEqual([second]);
  });

  test("an image that something covers falls back to half blocks", () => {
    const { app, take } = view(
      { image: solid(4, 4, RED), cover: true },
      { protocol: "kitty" },
    );
    const out = take();
    expect(kitty_ids(out)).toEqual([]);
    expect(app.screen.line(0)).toBe(" hi       ");
    expect(app.screen.styleAt(0, 0).bg).toBe(color("#ff0000"));
    app.exit();
  });

  test("graphics={false} keeps the image in half blocks", () => {
    const { app, take } = view(
      { image: solid(4, 4, RED), graphics: false },
      { protocol: "kitty" },
    );
    expect(kitty_ids(take())).toEqual([]);
    expect(app.screen.styleAt(0, 0).bg).toBe(color("#ff0000"));
    app.exit();
  });

  test("sixel waits for the cell size, which the app asks the terminal for", () => {
    const { app, terminal, take } = view(
      { image: solid(4, 4, RED) },
      { protocol: "sixel", cellSize: null },
    );
    const out = take();
    expect(out).toContain("\x1b[16t");
    expect(out).not.toContain("\x1bP");
    expect(app.screen.styleAt(0, 0).bg).toBe(color("#ff0000"));

    // the terminal answers: 4px tall, 2px wide cells
    terminal.input("\x1b[6;4;2t");
    app.render();
    expect(app.cellSize).toEqual({ width: 2, height: 4 });
    const drawn = take();
    // 4×4 pixels are now 2×1 cells, drawn at exactly 4×4 pixels
    expect(drawn).toContain('\x1b[1;1H\x1bP0;1;0q"1;1;4;4');
    expect(app.screen.line(0)).toBe("          ");

    // unchanged: not drawn again
    app.render();
    expect(take()).not.toContain("\x1bP");
    app.exit();
  });

  test("sixel and iTerm2 images stay off the last row, so the screen doesn't scroll", () => {
    // a 4-row screen: the image (2 rows), "below", and the last row is free
    const fits = view(
      { image: solid(4, 4, RED) },
      { protocol: "iterm", height: 4 },
    );
    expect(fits.take()).toContain("width=4;height=2");
    fits.app.exit();

    // a 2-row screen: the image fills it, and only its first row is drawn with pixels
    const full = view(
      { image: solid(4, 4, RED) },
      { protocol: "iterm", height: 2 },
    );
    expect(full.take()).toContain("width=4;height=1");
    expect(full.app.screen.styleAt(0, 1).bg).toBe(color("#ff0000"));
    full.app.exit();
  });

  test("the sixel encoder writes a palette color per pixel, with runs", () => {
    // pure red is palette color 210 (5 × 7 × 6); "@" is the top pixel of a sixel
    expect(sixelImage(new Uint8Array([255, 0, 0, 255]), 1, 1)).toBe(
      '\x1bP0;1;0q"1;1;1;1#210;2;100;0;0#210@\x1b\\',
    );
    const row = sixelImage(solid(6, 1, RED).pixels, 6, 1);
    expect(row).toContain("#210!6@");
  });

  test("the protocol is guessed from the environment, and MUDUI_IMAGES overrides it", () => {
    expect(detectImageProtocol({ TERM: "xterm-kitty" }, true)).toBe("kitty");
    expect(detectImageProtocol({ TERM_PROGRAM: "ghostty" }, true)).toBe(
      "kitty",
    );
    expect(detectImageProtocol({ TERM_PROGRAM: "WezTerm" }, true)).toBe(
      "iterm",
    );
    expect(detectImageProtocol({ TERM_PROGRAM: "iTerm.app" }, true)).toBe(
      "iterm",
    );
    expect(detectImageProtocol({ TERM: "foot" }, true)).toBe("sixel");
    expect(detectImageProtocol({ WT_SESSION: "1" }, true)).toBe("sixel");
    expect(detectImageProtocol({ TERM: "xterm-256color" }, true)).toBe(
      "blocks",
    );
    expect(
      detectImageProtocol({ TERM: "xterm-kitty", TMUX: "/tmp/tmux" }, true),
    ).toBe("blocks");
    expect(detectImageProtocol({ TERM: "xterm-kitty" }, false)).toBe("blocks");
    expect(
      detectImageProtocol({ TERM: "xterm", MUDUI_IMAGES: "sixel" }, true),
    ).toBe("sixel");
  });

  test("the cell size reply is parsed as a report, not as keys", () => {
    expect(new InputParser().feed("\x1b[6;18;9t")).toEqual([
      { kind: "cellsize", width: 9, height: 18 },
    ]);
  });
});

describe("loadImage", () => {
  const fixture = `${import.meta.dir}/fixtures/png/rgba-8.png`;

  test("reads PNG files, JPEG bytes and raw pixels", async () => {
    const png = await loadImage(fixture);
    expect([png.width, png.height]).toEqual([4, 2]);
    expect(png.pixels.length).toBe(4 * 2 * 4);

    const jpeg = await new Bun.Image(encodePng(solid(16, 8, RED)))
      .jpeg({ quality: 95 })
      .bytes();
    const decoded = await loadImage(jpeg);
    expect([decoded.width, decoded.height]).toEqual([16, 8]);
    expect(decoded.pixels[0]).toBeGreaterThan(240);

    const raw = solid(2, 2, BLUE);
    expect(await loadImage(raw)).toBe(raw);
  });

  test("large images are scaled down to maxSize", async () => {
    const big = encodePng(solid(400, 100, GREEN));
    const loaded = await loadImage(big, { maxSize: 100 });
    expect([loaded.width, loaded.height]).toEqual([100, 25]);
  });

  test("errors say what went wrong", async () => {
    await expect(loadImage("missing/photo.png")).rejects.toThrow(
      'The image "missing/photo.png" does not exist.',
    );
    await expect(loadImage(new Uint8Array([1, 2, 3]))).rejects.toThrow(
      "Could not read the image",
    );
  });
});

describe("sample images", () => {
  const folder = `${import.meta.dir}/fixtures/images`;
  const card = drawTestCard();

  /** Mean difference per color channel between two images of the same size (0-255) */
  function difference(a: RgbaImage, b: RgbaImage): number {
    let sum = 0;
    for (let i = 0; i < a.pixels.length; i++)
      if (i % 4 !== 3) sum += Math.abs(a.pixels[i] - b.pixels[i]);
    return sum / ((a.pixels.length / 4) * 3);
  }

  test("sample.png is the test card, pixel for pixel", async () => {
    // fails when test-card.ts changed without running generate.ts again
    const loaded = await loadImage(`${folder}/sample.png`);
    expect(loaded.pixels).toEqual(card.pixels);
  });

  // how far each format may drift from the card: lossy formats blur the
  // stripes and the zone plate, GIF has only 256 colors
  const everywhere: [string, number][] = [
    ["jpg", 4],
    ["webp", 4],
    ["gif", 2],
    ["bmp", 0],
  ];
  for (const [format, tolerance] of everywhere) {
    test(`reads sample.${format}`, async () => {
      const loaded = await loadImage(`${folder}/sample.${format}`);
      expect([loaded.width, loaded.height]).toEqual([card.width, card.height]);
      expect(difference(loaded, card)).toBeLessThanOrEqual(tolerance);
    });
  }

  test("keeps transparency in PNG and WebP", async () => {
    const expected = drawTestCard(undefined, undefined, true);
    for (const name of ["transparent.png", "transparent.webp"]) {
      const loaded = await loadImage(`${folder}/${name}`);
      for (let i = 3; i < expected.pixels.length; i += 4)
        if (loaded.pixels[i] !== expected.pixels[i])
          throw new Error(`${name}: alpha differs at pixel ${(i - 3) / 4}`);
    }
  });

  // Bun.Image reads these with the system's codecs, which Linux doesn't have
  const system_codecs: [string, number][] = [
    ["tiff", 0],
    ["avif", 6],
    ["heic", 6],
  ];
  const has_system_codecs =
    process.platform === "darwin" || process.platform === "win32";
  for (const [format, tolerance] of system_codecs) {
    test.if(has_system_codecs)(`reads sample.${format}`, async () => {
      const loaded = await loadImage(`${folder}/sample.${format}`);
      expect([loaded.width, loaded.height]).toEqual([card.width, card.height]);
      expect(difference(loaded, card)).toBeLessThanOrEqual(tolerance);
    });
    test.if(!has_system_codecs)(
      `explains that sample.${format} can't be read here`,
      async () => {
        await expect(loadImage(`${folder}/sample.${format}`)).rejects.toThrow(
          "HEIC, AVIF and TIFF on macOS and Windows",
        );
      },
    );
  }
});

describe("Image component", () => {
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(5);
  };

  test("shows the alt text while loading, then the image", async () => {
    const t = renderTest(ImageFile, {
      width: 20,
      height: 5,
      props: { src: `${import.meta.dir}/fixtures/png/rgba-8.png`, width: 8 },
    });
    expect(t.frame()).toContain("[photo]");
    await until(() => t.frame().includes("loaded"));
    expect(t.frame()).not.toContain("[photo]");
    // 4×2 pixels with 10×20 pixel cells, 8 columns wide: 2 rows
    expect(t.frame().split("\n")[2]).toBe("loaded");
    t.unmount();
  });

  test("keeps the alt text and reports the error when the file is missing", async () => {
    const t = renderTest(ImageFile, {
      width: 60,
      height: 5,
      props: { src: "nope.png" },
    });
    await until(() => t.frame().includes("does not exist"));
    expect(t.frame()).toContain("[photo]");
    expect(t.frame()).toContain('The image "nope.png" does not exist.');
    t.unmount();
  });
});
