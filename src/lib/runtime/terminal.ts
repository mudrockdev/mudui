/**
 * Terminal I/O backends: the real terminal (stdin/stdout), and an in-memory
 * one for tests and headless rendering.
 */
import type { CellSize } from "../renderer/image.js";
import type { ColorDepth } from "../renderer/screen.js";
import { detectImageProtocol, type ImageProtocol } from "./graphics.js";

export interface TerminalSetup {
  fullscreen: boolean;
  mouse: boolean;
}

export interface Terminal {
  readonly columns: number;
  readonly rows: number;
  readonly colorDepth: ColorDepth;
  /** How the terminal shows images (default `"blocks"`: half-block characters) */
  readonly imageProtocol?: ImageProtocol;
  /**
   * The size of a cell in pixels, when known up front. Otherwise the app
   * asks the terminal once it shows an image with a graphics protocol.
   */
  readonly cellSize?: CellSize;
  write(data: string): void;
  /** Subscribes to raw input. Returns an unsubscribe function. */
  onData(listener: (data: string) => void): () => void;
  /** Subscribes to size changes. Returns an unsubscribe function. */
  onResize(listener: () => void): () => void;
  /**
   * Subscribes to the terminal going away (hangup, closed input or output).
   * Returns an unsubscribe function.
   */
  onClose?(listener: () => void): () => void;
  /** Prepares the terminal (raw mode, alternate screen, mouse reporting, ...) */
  setup(options: TerminalSetup): void;
  /** Undoes `setup` */
  restore(): void;
}

const ESC = "\x1b[";

export const sequences = {
  altScreenOn: `${ESC}?1049h`,
  altScreenOff: `${ESC}?1049l`,
  hideCursor: `${ESC}?25l`,
  showCursor: `${ESC}?25h`,
  clear: `${ESC}2J${ESC}H`,
  mouseOn: `${ESC}?1000h${ESC}?1002h${ESC}?1006h`,
  mouseOff: `${ESC}?1006l${ESC}?1002l${ESC}?1000l`,
  pasteOn: `${ESC}?2004h`,
  pasteOff: `${ESC}?2004l`,
  reset: `${ESC}0m`,
};

/** Colour depths from fewest to most colours */
const DEPTHS: ColorDepth[] = ["none", "16", "256", "truecolor"];

/**
 * How many colours a terminal shows, from its environment variables:
 * `NO_COLOR`, `COLORTERM`, `TERM` and the variables of terminals known to have
 * truecolor. Output that isn't a terminal gets no colour.
 *
 * `FORCE_COLOR` turns colour on anyway, with at least `1` 16 colours, `2` 256
 * or `3` truecolor (any other value means 16). `FORCE_COLOR=0` turns it off.
 */
export function detectColorDepth(
  env: Record<string, string | undefined>,
  isTTY: boolean,
): ColorDepth {
  if ("NO_COLOR" in env && env.NO_COLOR !== "") return "none";
  const force = env.FORCE_COLOR;
  if (force === "0" || force === "false") return "none";
  if (force === undefined && !isTTY) return "none";

  const detected = terminalColorDepth(env);
  const forced: ColorDepth =
    force === "3" ? "truecolor" : force === "2" ? "256" : "16";
  if (force === undefined) return detected;
  return DEPTHS.indexOf(forced) > DEPTHS.indexOf(detected) ? forced : detected;
}

/** The colours a terminal shows, judged by its name and variables */
function terminalColorDepth(
  env: Record<string, string | undefined>,
): ColorDepth {
  if (env.COLORTERM === "truecolor" || env.COLORTERM === "24bit")
    return "truecolor";
  if (/^(xterm-kitty|xterm-ghostty|wezterm|alacritty)$/.test(env.TERM ?? ""))
    return "truecolor";
  if (
    env.TERM_PROGRAM === "iTerm.app" ||
    env.TERM_PROGRAM === "vscode" ||
    env.WT_SESSION
  )
    return "truecolor";
  if (/256/.test(env.TERM ?? "")) return "256";
  return "16";
}

type ReadStream = NodeJS.ReadStream;
type WriteStream = NodeJS.WriteStream;

export interface NodeTerminalOptions {
  stdin?: ReadStream;
  stdout?: WriteStream;
  colorDepth?: ColorDepth;
  /** How to show images (default: guessed from the environment, see {@link detectImageProtocol}) */
  imageProtocol?: ImageProtocol;
}

/** The real terminal, via Node-compatible streams (works in Bun and Node) */
export class NodeTerminal implements Terminal {
  readonly stdin: ReadStream;
  readonly stdout: WriteStream;
  readonly colorDepth: ColorDepth;
  readonly imageProtocol: ImageProtocol;
  #options: TerminalSetup | null = null;
  #was_raw = false;
  #restore_on_exit = () => this.restore();
  /** Set once the terminal is gone (e.g. its window closed): writes would fail */
  #closed = false;
  #close_listeners = new Set<() => void>();
  #on_close = () => {
    if (this.#closed) return;
    this.#closed = true;
    for (const listener of [...this.#close_listeners]) listener();
  };

  constructor(options: NodeTerminalOptions = {}) {
    this.stdin = options.stdin ?? process.stdin;
    this.stdout = options.stdout ?? process.stdout;
    this.colorDepth =
      options.colorDepth ?? detectColorDepth(process.env, !!this.stdout.isTTY);
    this.imageProtocol =
      options.imageProtocol ??
      (this.colorDepth === "none"
        ? "blocks"
        : detectImageProtocol(process.env, !!this.stdout.isTTY));
  }

  get columns(): number {
    return this.stdout.columns || 80;
  }

  get rows(): number {
    return this.stdout.rows || 24;
  }

  write(data: string): void {
    if (this.#closed) return;
    try {
      this.stdout.write(data);
    } catch {
      // EIO / EPIPE: the terminal is gone
      this.#on_close();
    }
  }

  onData(listener: (data: string) => void): () => void {
    const handler = (chunk: Buffer | string) => listener(chunk.toString());
    this.stdin.on("data", handler);
    return () => this.stdin.off("data", handler);
  }

  onClose(listener: () => void): () => void {
    if (this.#close_listeners.size === 0) {
      this.stdin.on("end", this.#on_close);
      this.stdin.on("error", this.#on_close);
      this.stdout.on("error", this.#on_close);
    }
    this.#close_listeners.add(listener);
    return () => {
      this.#close_listeners.delete(listener);
      if (this.#close_listeners.size > 0) return;
      this.stdin.off("end", this.#on_close);
      this.stdin.off("error", this.#on_close);
      this.stdout.off("error", this.#on_close);
    };
  }

  onResize(listener: () => void): () => void {
    this.stdout.on("resize", listener);
    return () => this.stdout.off("resize", listener);
  }

  setup(options: TerminalSetup): void {
    this.#options = options;
    if (this.stdin.isTTY) {
      this.#was_raw = this.stdin.isRaw;
      this.stdin.setRawMode(true);
    }
    this.stdin.setEncoding("utf8");
    this.stdin.resume();

    let out = sequences.hideCursor + sequences.pasteOn;
    if (options.fullscreen) out = sequences.altScreenOn + sequences.clear + out;
    if (options.mouse) out += sequences.mouseOn;
    this.write(out);

    process.on("exit", this.#restore_on_exit);
  }

  restore(): void {
    const options = this.#options;
    if (!options) return;
    this.#options = null;
    process.off("exit", this.#restore_on_exit);

    let out = sequences.reset + sequences.pasteOff + sequences.showCursor;
    if (options.mouse) out += sequences.mouseOff;
    if (options.fullscreen) out += sequences.altScreenOff;
    this.write(out);

    // after a hangup the tty is gone and these fail (EIO); still stop reading,
    // or the process keeps polling a dead terminal
    try {
      if (this.stdin.isTTY && !this.#closed)
        this.stdin.setRawMode(this.#was_raw);
    } catch {
      this.#closed = true;
    }
    this.stdin.pause();
  }
}

/** An in-memory terminal: captures output and lets you feed input. */
export class VirtualTerminal implements Terminal {
  columns: number;
  rows: number;
  readonly colorDepth: ColorDepth;
  /** How images are shown (default `"blocks"`). Set before rendering to test a graphics protocol. */
  imageProtocol: ImageProtocol = "blocks";
  /** The cell size in pixels, if the terminal should know it from the start */
  cellSize?: CellSize;
  output = "";
  #data = new Set<(data: string) => void>();
  #resize = new Set<() => void>();

  constructor(columns = 80, rows = 24, colorDepth: ColorDepth = "truecolor") {
    this.columns = columns;
    this.rows = rows;
    this.colorDepth = colorDepth;
  }

  write(data: string): void {
    this.output += data;
  }

  onData(listener: (data: string) => void): () => void {
    this.#data.add(listener);
    return () => this.#data.delete(listener);
  }

  onResize(listener: () => void): () => void {
    this.#resize.add(listener);
    return () => this.#resize.delete(listener);
  }

  setup(): void {}
  restore(): void {}

  /** Simulates the user typing raw input */
  input(data: string): void {
    for (const listener of [...this.#data]) listener(data);
  }

  resize(columns: number, rows: number): void {
    this.columns = columns;
    this.rows = rows;
    for (const listener of [...this.#resize]) listener();
  }
}
