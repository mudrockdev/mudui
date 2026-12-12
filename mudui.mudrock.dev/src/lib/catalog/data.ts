import type { CatalogEntry } from "./types.ts";

export const dataComponents: CatalogEntry[] = [
  {
    name: "Table",
    group: "Data",
    description:
      "A table of `rows` with a highlighted row you can move with the keys or the mouse. Each entry in `columns` picks a field by `key` and can set its width, alignment, colour or a `format` function; `onselect` runs on Enter or a click.",
    demo: "Table",
    width: 52,
    height: 12,
    tryIt: "Move with the arrow keys and press Enter, or click a row.",
  },
  {
    name: "Tree",
    group: "Data",
    description:
      "An expandable tree of `nodes`, such as a file browser. Every node needs an `id` that is unique in the whole tree; bind `expanded` to the ids of the open nodes, and `onselect` runs on Enter or a click.",
    demo: "Tree",
    width: 56,
    height: 13,
    tryIt:
      "Move with the arrow keys, open and close folders with Right and Left, and press Enter to select.",
  },
  {
    name: "LogView",
    group: "Data",
    description:
      "A scrolling list of log `lines` that sticks to the newest line as lines are added, until the user scrolls up. Give it a `height`, or `grow` inside a sized parent.",
    demo: "LogView",
    width: 64,
    height: 14,
    tryIt:
      "Press Tab to focus the log, then scroll with the arrow keys, Home and End.",
  },
  {
    name: "BarChart",
    group: "Data",
    description:
      "Horizontal bars for a few labelled values, scaled so the largest value fills the width unless you set `max`. Use `format` to show the values as money, percentages and so on.",
    demo: "BarChart",
    width: 60,
    height: 10,
  },
  {
    name: "Sparkline",
    group: "Data",
    description:
      "A one-line chart of a list of numbers. With `width`, it shows only the most recent values, which suits live data; set `min` and `max` to keep the scale fixed.",
    demo: "Sparkline",
    width: 60,
    height: 5,
  },
  {
    name: "KeyHints",
    group: "Data",
    description:
      "A line of keyboard shortcuts and what they do, usually at the bottom of the screen. It only shows the hints; handle the keys yourself, for example with `useInput`.",
    demo: "KeyHints",
    width: 60,
    height: 7,
    tryIt: "Press n, e, d, ? or / to see the key picked up.",
  },
];
