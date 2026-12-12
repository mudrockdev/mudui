/**
 * Terminal frames captured from real mudui apps by `screens/capture.ts`
 * (run `bun run screens`), drawn on the site with `TerminalScreen.svelte`.
 */
import counter from "./screens/counter.json";
import taskboard from "./screens/taskboard.json";

/**
 * A colour: a number from 0 to 15 for the terminal's own palette (the
 * `--term-0` to `--term-15` CSS variables), or a CSS hex colour.
 */
export type CellColor = number | string;

/** A stretch of cells on one row that share the same style */
export interface Run {
  text: string;
  fg?: CellColor;
  bg?: CellColor;
  bold?: true;
  dim?: true;
  italic?: true;
  underline?: true;
  inverse?: true;
  strike?: true;
  /** The run is one wide character (such as an emoji) that takes two cells */
  wide?: true;
}

/** One captured frame */
export interface ScreenData {
  width: number;
  height: number;
  rows: Run[][];
}

export const screens = {
  counter: counter as ScreenData,
  taskboard: taskboard as ScreenData,
};
