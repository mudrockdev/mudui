/**
 * Turns a mudui screen (its grid of cells) into the rows of styled runs that
 * `TerminalScreen.svelte` draws. Used by `screens/capture.ts` for the saved
 * frames, and by `LiveTerminal.svelte` for the live demos.
 */
import type { Screen } from "mudui";
import type { Run, ScreenData } from "./screens.ts";

/** The screen as rows of styled runs, ready for `TerminalScreen.svelte` */
export function screenToData(screen: Screen): ScreenData {
  return { width: screen.width, height: screen.height, rows: toRows(screen) };
}

type CellColor = NonNullable<Run["fg"]>;

const TRUECOLOR = 0x1000000;

function cellColor(color: number): CellColor | undefined {
  if (color < 0) return undefined; // the terminal's default colour
  if (color & TRUECOLOR)
    return hex((color >> 16) & 0xff, (color >> 8) & 0xff, color & 0xff);
  if (color < 16) return color;
  return xterm256(color);
}

/** The standard xterm colours for palette entries 16 to 255 */
function xterm256(index: number): string {
  if (index >= 232) {
    const level = 8 + (index - 232) * 10;
    return hex(level, level, level);
  }
  const i = index - 16;
  const level = (n: number) => (n === 0 ? 0 : 55 + n * 40);
  return hex(
    level(Math.floor(i / 36)),
    level(Math.floor(i / 6) % 6),
    level(i % 6),
  );
}

function hex(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function styleOf(screen: Screen, i: number): Omit<Run, "text"> {
  const attrs = screen.attrs[i];
  const style: Omit<Run, "text"> = {};
  const fg = cellColor(screen.fg[i]);
  const bg = cellColor(screen.bg[i]);
  if (fg !== undefined) style.fg = fg;
  if (bg !== undefined) style.bg = bg;
  if (attrs & 1) style.bold = true;
  if (attrs & 2) style.dim = true;
  if (attrs & 4) style.italic = true;
  if (attrs & 8) style.underline = true;
  if (attrs & 16) style.inverse = true;
  if (attrs & 32) style.strike = true;
  return style;
}

/** Turns the screen into rows of styled runs */
function toRows(screen: Screen): Run[][] {
  const rows: Run[][] = [];
  for (let y = 0; y < screen.height; y++) {
    const row: Run[] = [];
    let current: Run | undefined;
    for (let x = 0; x < screen.width; x++) {
      const i = y * screen.width + x;
      const width = screen.widths[i];
      if (width === 0) continue; // second half of a wide character
      const style = styleOf(screen, i);
      const char = screen.chars[i];
      if (width === 2) {
        row.push({ text: char, ...style, wide: true });
        current = undefined;
      } else if (current && sameStyle(current, style)) {
        current.text += char;
      } else {
        current = { text: char, ...style };
        row.push(current);
      }
    }
    // Drop trailing unstyled spaces, they only make the file bigger
    const last = row.at(-1);
    if (last && Object.keys(last).length === 1) {
      last.text = last.text.trimEnd();
      if (!last.text) row.pop();
    }
    rows.push(row);
  }
  return rows;
}

function sameStyle(run: Run, style: Omit<Run, "text">): boolean {
  if (run.wide) return false;
  const keys = new Set([...Object.keys(run), ...Object.keys(style)]);
  keys.delete("text");
  for (const key of keys) {
    if (run[key as keyof Run] !== style[key as keyof typeof style])
      return false;
  }
  return true;
}
