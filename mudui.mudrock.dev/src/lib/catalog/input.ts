import type { CatalogEntry } from "./types.ts";

export const inputComponents: CatalogEntry[] = [
  {
    name: "Button",
    group: "Input",
    description:
      "A button that runs `onclick` when it is clicked, or pressed with Enter or Space while it has focus. Variants colour it for the main action or a dangerous one.",
    demo: "Button",
    width: 64,
    height: 7,
    tryIt: "Tab between the buttons and press Enter, or click them.",
  },
  {
    name: "TextInput",
    group: "Input",
    description:
      "A single-line text field. Use `bind:value` to read what was typed, `mask` to hide a password, and `onsubmit` to act on Enter. Long text scrolls sideways, and the usual Emacs-style editing keys work.",
    demo: "TextInput",
    width: 72,
    height: 9,
    tryIt: "Type a name, press Tab, type a password and press Enter.",
  },
  {
    name: "TextArea",
    group: "Input",
    description:
      "A multi-line text editor that scrolls both ways. `height` sets the visible rows, `lineNumbers` adds a gutter, and `onsubmit` runs on ctrl+s or alt+Enter, since Enter adds a new line.",
    demo: "TextArea",
    width: 64,
    height: 12,
    tryIt: "Type some lines, then press ctrl+s or alt+Enter to save.",
  },
  {
    name: "Checkbox",
    group: "Input",
    description:
      "A box that is ticked or not, with a label. Use `bind:checked` for its state, or `onchange` to hear about changes.",
    demo: "Checkbox",
    width: 64,
    height: 10,
    tryIt: "Tab to a checkbox and press Space, or click it.",
  },
  {
    name: "Switch",
    group: "Input",
    description:
      "An on/off toggle for settings that take effect straight away. It works like `Checkbox`, with `bind:checked`, `label` and `onchange`, and the arrow keys also set it.",
    demo: "Switch",
    width: 72,
    height: 9,
    tryIt:
      "Press Space to flip a switch, or turn on airplane mode to switch the others off.",
  },
  {
    name: "RadioGroup",
    group: "Input",
    description:
      'Picks one option out of a few. `items` are strings or `{ label, value, disabled }` objects, `bind:value` holds the chosen value, and `direction="row"` lays them out side by side. The whole group is one tab stop.',
    demo: "RadioGroup",
    width: 72,
    height: 11,
    tryIt:
      "Use the arrow keys to choose, Tab to move to the next group, or click an option.",
  },
  {
    name: "Select",
    group: "Input",
    description:
      "A scrolling list to pick one item from. `bind:value` follows the highlighted item, and `onselect` runs when one is chosen with Enter or a click. Items can have a `hint` and can be `disabled`.",
    demo: "Select",
    width: 64,
    height: 12,
    tryIt: "Move with Up and Down, and press Enter to choose a region.",
  },
  {
    name: "MultiSelect",
    group: "Input",
    description:
      "A checklist for choosing several items. `bind:value` is the array of checked values, Space toggles the highlighted item, `a` toggles all of them, and `onsubmit` runs on Enter.",
    demo: "MultiSelect",
    width: 64,
    height: 13,
    tryIt:
      "Move with Up and Down, press Space to toggle a topping, and Enter to order.",
  },
  {
    name: "Combobox",
    group: "Input",
    description:
      "A search box over a list, with fuzzy matching that highlights the matched letters. `bind:value` holds the last chosen item, `bind:query` the search text, and `height` the number of results shown.",
    demo: "Combobox",
    width: 64,
    height: 15,
    tryIt:
      'Type a few letters, such as "sc", then press Enter to choose the top match.',
  },
  {
    name: "Slider",
    group: "Input",
    description:
      "Picks a number in a range by moving a knob along a track. Set `min`, `max` and `step`, use `bind:value` for the number, and `format` to change how the value is shown.",
    demo: "Slider",
    width: 64,
    height: 8,
    tryIt:
      "Press the arrow keys or click the track, and Tab to the next slider.",
  },
];
