/**
 * A mudui terminal that lives in a web page. mudui writes its usual escape
 * sequences to it; the page ignores them and draws `app.screen` instead, after
 * each frame (see `LiveTerminal.svelte`). Input arrives as the same bytes a real
 * terminal would send, from `keyboardInput()` and the mouse helpers in `keys.ts`.
 */
import type { ColorDepth, Terminal } from "mudui";

export class BrowserTerminal implements Terminal {
  readonly colorDepth: ColorDepth = "truecolor";
  columns: number;
  rows: number;
  #onFrame: () => void;
  #data = new Set<(data: string) => void>();
  #resize = new Set<() => void>();

  /** `onFrame` is called whenever mudui has drawn something */
  constructor(columns: number, rows: number, onFrame: () => void) {
    this.columns = columns;
    this.rows = rows;
    this.#onFrame = onFrame;
  }

  write(): void {
    this.#onFrame();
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

  /** Sends input to the app, as raw terminal bytes */
  input(data: string): void {
    for (const listener of [...this.#data]) listener(data);
  }

  resize(columns: number, rows: number): void {
    this.columns = columns;
    this.rows = rows;
    for (const listener of [...this.#resize]) listener();
  }
}
