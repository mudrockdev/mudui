import type { CatalogEntry } from "./types.ts";

export const layoutComponents: CatalogEntry[] = [
  {
    name: "Box",
    group: "Layout",
    description:
      "A component version of the `<box>` primitive, a flex container that stacks its children in a column, or in a line with `row`. It takes the same attributes, such as `gap`, `padding`, `grow`, `border` and `title`.",
    demo: "Box",
    width: 60,
    height: 10,
  },
  {
    name: "Text",
    group: "Layout",
    description:
      "A component version of the `<txt>` primitive, a block of text that wraps to fit. Nest it to style part of a line, and use `wrap` to truncate instead of wrapping.",
    demo: "Text",
    width: 50,
    height: 10,
  },
  {
    name: "Panel",
    group: "Layout",
    description:
      "A box with a rounded border and a `title`. The border takes the `accent` colour while something inside the panel has focus.",
    demo: "Panel",
    width: 64,
    height: 8,
    tryIt: "Press Tab to move between the fields and watch the borders.",
  },
  {
    name: "Divider",
    group: "Layout",
    description:
      "A line that separates content, with an optional `title`. Set `vertical` to divide the items of a row instead.",
    demo: "Divider",
    width: 52,
    height: 10,
  },
  {
    name: "Spacer",
    group: "Layout",
    description:
      "Empty space. Without `size` it grows to fill the free space in its row or column, which pushes what comes after it to the far end; with `size` it is that many cells.",
    demo: "Spacer",
    width: 56,
    height: 6,
  },
  {
    name: "ScrollView",
    group: "Layout",
    description:
      "An area that scrolls its content when it is taller than the view, with a scrollbar. Give it a `height`, a `maxHeight`, or `grow` inside a sized parent; `bind:offset` reads or sets the scroll position, and `follow` keeps it at the bottom as content is added.",
    demo: "ScrollView",
    width: 72,
    height: 14,
    tryIt:
      "Scroll with the mouse wheel, or press Tab and use the arrow keys, Page Up and Page Down.",
  },
  {
    name: "Scrollbar",
    group: "Layout",
    description:
      "A vertical scrollbar that shows which part of the content is visible. `ScrollView` adds one for you; use it directly when you draw the visible rows yourself, passing `total`, `visible`, `offset` and `height`.",
    demo: "Scrollbar",
    width: 44,
    height: 14,
    tryIt:
      "Press the up and down arrows, or use the mouse wheel over the list.",
  },
  {
    name: "Collapsible",
    group: "Layout",
    description:
      "A header that shows or hides the content below it. `bind:open` holds whether it is open, and `ontoggle` runs when it changes.",
    demo: "Collapsible",
    width: 72,
    height: 10,
    tryIt:
      "Tab between the headers and press Enter or the arrow keys, or click one.",
  },
  {
    name: "Tabs",
    group: "Layout",
    description:
      "A row of tabs, of which one is active. `bind:value` holds the active tab; render the matching content yourself below it. When the tabs do not fit, the strip scrolls to keep the active one in view.",
    demo: "Tabs",
    width: 64,
    height: 9,
    tryIt:
      "Press the left and right arrows or the numbers 1 to 3, or click a tab.",
  },
];
