/**
 * Shows images with real pixels on terminals that have a graphics protocol.
 *
 * Images are always painted into the cells as half blocks first. Each frame,
 * the graphics layer takes the images that nothing is drawn over, blanks
 * their cells, and after the cell diff is written, draws the pixels on top.
 * An image that something covers (a modal, a toast) falls back to its half
 * blocks for as long as it is covered, so overlays always look right.
 */
import type { Rect } from "../renderer/geometry.js";
import {
  DEFAULT_CELL_SIZE,
  resample,
  type CellSize,
  type Crop,
  type RgbaImage,
} from "../renderer/image.js";
import { DEFAULT_COLOR } from "../renderer/style.js";
import type { ImagePlacement, Screen } from "../renderer/screen.js";
import {
  itermImage,
  kittyDelete,
  kittyImage,
  sixelImage,
} from "./image-protocols.js";

/**
 * How a terminal shows images:
 *
 * - `kitty`: the kitty graphics protocol (kitty, Ghostty)
 * - `sixel`: sixel graphics (foot, Windows Terminal, Konsole, mlterm, Contour)
 * - `iterm`: iTerm2 inline images (iTerm2, WezTerm)
 * - `blocks`: half-block characters, two pixels per cell. Works in every
 *   terminal with colors.
 */
export type ImageProtocol = "kitty" | "sixel" | "iterm" | "blocks";

const PROTOCOLS: readonly ImageProtocol[] = [
  "kitty",
  "sixel",
  "iterm",
  "blocks",
];

/**
 * Picks the image protocol for a terminal from its environment variables.
 * `MUDUI_IMAGES` (`kitty`, `sixel`, `iterm` or `blocks`) overrides the guess.
 * Inside tmux or GNU screen, and when the output is not a terminal, it is
 * `blocks`: multiplexers don't pass graphics through by default.
 */
export function detectImageProtocol(
  env: Record<string, string | undefined>,
  isTTY: boolean,
): ImageProtocol {
  const forced = env.MUDUI_IMAGES?.toLowerCase();
  if (forced && (PROTOCOLS as readonly string[]).includes(forced))
    return forced as ImageProtocol;
  if (!isTTY || env.TMUX || env.STY) return "blocks";

  const term = env.TERM ?? "";
  const program = env.TERM_PROGRAM ?? "";
  if (env.KITTY_WINDOW_ID || term === "xterm-kitty") return "kitty";
  if (term === "xterm-ghostty" || program === "ghostty") return "kitty";
  if (
    program === "iTerm.app" ||
    program === "WezTerm" ||
    env.WEZTERM_EXECUTABLE
  )
    return "iterm";
  if (
    term.startsWith("foot") ||
    term === "mlterm" ||
    term === "contour" ||
    env.KONSOLE_VERSION ||
    env.WT_SESSION
  )
    return "sixel";
  return "blocks";
}

/** An image the layer shows (or is about to show) with the graphics protocol */
interface Shown {
  image: RgbaImage;
  /** The cells the pixels cover */
  area: Rect;
  /** The part of the image drawn into `area`, in image pixels */
  crop: Crop;
  /** `area` and `crop` as text, to compare frames */
  key: string;
  /** The kitty image id (0 until sent) */
  id: number;
  /** Already on the terminal from an earlier frame, unchanged */
  kept: boolean;
}

export class GraphicsLayer {
  readonly protocol: Exclude<ImageProtocol, "blocks">;
  /** The pixel size of a cell, once the terminal has reported it */
  cellSize: CellSize | null;

  /** What is on the terminal now, by element (or placement, for images without one) */
  #shown = new Map<object, Shown>();
  /** What the frame being written shows (between `prepare` and `draw`) */
  #next = new Map<object, Shown>();
  /** Kitty images to delete once their replacements are drawn */
  #stale: number[] = [];
  /** Kitty image ids are shared by every program in the terminal window: start somewhere random */
  #next_id = 1 + Math.floor(Math.random() * 0x3fffffff);

  constructor(
    protocol: Exclude<ImageProtocol, "blocks">,
    cellSize: CellSize | null = null,
  ) {
    this.protocol = protocol;
    this.cellSize = cellSize;
  }

  /**
   * Before the cell diff: picks the images to show with real pixels, blanks
   * their cells in `screen`, and handles images that went away or changed.
   * For sixel and iTerm2 images, whose pixels are part of the cells they
   * cover, it marks those cells as changed in `previous`, so the diff
   * repaints them.
   */
  prepare(screen: Screen, previous: Screen | null): void {
    const next = new Map<object, Shown>();
    // sixel draws at the exact pixel size, so it has to know the cell size
    const usable = this.protocol !== "sixel" || this.cellSize !== null;
    if (usable) {
      for (const placement of screen.images) {
        const shown = this.#placement(screen, placement);
        if (shown) next.set(placement.element ?? placement, shown);
      }
    }

    for (const [owner, old] of this.#shown) {
      const now = next.get(owner);
      if (now && now.image === old.image && now.key === old.key) {
        now.id = old.id;
        now.kept = true;
        continue;
      }
      if (this.protocol === "kitty") this.#stale.push(old.id);
      else if (previous) invalidate(previous, old.area);
    }
    this.#next = next;
  }

  /** After the cell diff: the output that draws the images on top of the cells */
  draw(screen: Screen, previous: Screen | null): string {
    let out = "";
    for (const shown of this.#next.values()) {
      // sixel and iTerm2 pixels are erased when the diff writes into their cells
      const erased =
        this.protocol !== "kitty" &&
        (!previous || cells_differ(previous, screen, shown.area));
      if (shown.kept && !erased) continue;
      out +=
        `\x1b[${shown.area.y + 1};${shown.area.x + 1}H` + this.#encode(shown);
    }
    for (const id of this.#stale) out += kittyDelete(id);
    this.#stale = [];
    this.#shown = this.#next;
    this.#next = new Map();
    return out;
  }

  /**
   * Forgets every image this layer drew, and returns the output that removes
   * them: on exit, and when the screen was cleared (a clear doesn't remove
   * kitty images).
   */
  clear(): string {
    let out = "";
    if (this.protocol === "kitty")
      for (const shown of this.#shown.values()) out += kittyDelete(shown.id);
    this.#shown = new Map();
    return out;
  }

  /** The image as shown with the protocol, or `null` when it has to stay in half blocks */
  #placement(screen: Screen, placement: ImagePlacement): Shown | null {
    if (!placement.graphics) return null;
    let area = placement.visible;
    // sixel and iTerm2 images move the cursor below them: on the last row
    // that would scroll the whole screen, so that row stays in half blocks
    if (this.protocol !== "kitty" && area.y + area.height >= screen.height) {
      area = { ...area, height: screen.height - 1 - area.y };
      if (area.height <= 0) return null;
    }
    if (!uncovered(screen, placement, area)) return null;

    // blank the cells: the pixels go on top, and transparent pixels show the background
    const visible = placement.visible;
    for (let y = area.y; y < area.y + area.height; y++) {
      for (let x = area.x; x < area.x + area.width; x++) {
        const under =
          placement.under[(y - visible.y) * visible.width + (x - visible.x)];
        screen.paintCell(x, y, " ", DEFAULT_COLOR, under, placement.stamp);
      }
    }

    const { rect, crop: full } = placement;
    const crop: Crop = {
      x: full.x + ((area.x - rect.x) / rect.width) * full.width,
      y: full.y + ((area.y - rect.y) / rect.height) * full.height,
      width: (area.width / rect.width) * full.width,
      height: (area.height / rect.height) * full.height,
    };
    return {
      image: placement.image,
      area,
      crop,
      key: `${area.x},${area.y},${area.width},${area.height}:${crop.x},${crop.y},${crop.width},${crop.height}`,
      id: 0,
      kept: false,
    };
  }

  #encode(shown: Shown): string {
    const { area, crop, image } = shown;
    const cell = this.cellSize ?? DEFAULT_CELL_SIZE;
    let width = area.width * cell.width;
    let height = area.height * cell.height;
    if (this.protocol !== "sixel") {
      // kitty and iTerm2 stretch the image to its cells: never send more
      // pixels than the image has
      const scale = Math.min(1, crop.width / width, crop.height / height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const pixels = resample(image, crop, width, height);
    if (this.protocol === "sixel") return sixelImage(pixels, width, height);
    if (this.protocol === "iterm")
      return itermImage(pixels, width, height, area.width, area.height);
    shown.id = this.#next_id++;
    return kittyImage(pixels, width, height, area.width, area.height, shown.id);
  }
}

/** Whether every cell of `area` still shows the image (nothing was painted over it) */
function uncovered(
  screen: Screen,
  placement: ImagePlacement,
  area: Rect,
): boolean {
  const owner = screen.owner;
  if (!owner) return false;
  for (let y = area.y; y < area.y + area.height; y++) {
    const row = y * screen.width;
    for (let x = area.x; x < area.x + area.width; x++)
      if (owner[row + x] !== placement.stamp) return false;
  }
  return true;
}

/** Whether any cell of `area` differs between the two screens */
function cells_differ(a: Screen, b: Screen, area: Rect): boolean {
  if (a.width !== b.width || a.height !== b.height) return true;
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      const i = y * a.width + x;
      if (
        a.chars[i] !== b.chars[i] ||
        a.fg[i] !== b.fg[i] ||
        a.bg[i] !== b.bg[i] ||
        a.attrs[i] !== b.attrs[i] ||
        a.widths[i] !== b.widths[i]
      )
        return true;
    }
  }
  return false;
}

/** Marks the cells of `area` as unknown, so the next diff writes them again */
function invalidate(screen: Screen, area: Rect) {
  const x0 = Math.max(0, area.x);
  const x1 = Math.min(screen.width, area.x + area.width);
  const y0 = Math.max(0, area.y);
  const y1 = Math.min(screen.height, area.y + area.height);
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) screen.chars[y * screen.width + x] = "\0";
}
