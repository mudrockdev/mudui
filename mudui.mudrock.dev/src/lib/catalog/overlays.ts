import type { CatalogEntry } from "./types.ts";

export const overlayComponents: CatalogEntry[] = [
  {
    name: "Modal",
    group: "Overlays",
    description:
      "A dialog box centred over the screen. It keeps focus inside itself, calls `onclose` when Escape is pressed, and stops other key handlers from seeing keys while it is open. Show it with an `{#if}` directly inside your root `<box>`.",
    demo: "Modal",
    width: 64,
    height: 12,
    tryIt:
      "Press Enter to open the modal, type a new name and press Enter to save, or Escape to close it.",
  },
  {
    name: "CommandPalette",
    group: "Overlays",
    description:
      "A searchable list of commands in a modal. Each command has a `label` and a `run` function, and can have a `group` and a `shortcut` hint. It calls `onclose` on Escape and after a command runs, so close it there.",
    demo: "CommandPalette",
    width: 64,
    height: 14,
    tryIt:
      "Press Enter to open the palette, type to filter and press Enter to run a command, or press + to add one directly.",
  },
  {
    name: "DialogHost",
    group: "Overlays",
    description:
      "Shows the dialogs you open with `useDialog()`: `confirm`, `prompt` and `alert` return promises with the answer. Place one `DialogHost` directly inside your root `<box>`, or the dialogs never appear and their promises never settle.",
    demo: "DialogHost",
    width: 64,
    height: 12,
    tryIt:
      "Tab to Rename or Delete and press Enter, then answer the dialog or press Escape to cancel.",
  },
];
