/**
 * Turns browser keyboard and mouse events into the bytes a terminal would
 * send, so mudui apps in the page get the same input as in a real terminal.
 */
import { keySequence } from "mudui";

/** Keys that terminals have names for, as the browser names them */
const NAMED_KEYS = new Set([
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);

/**
 * The terminal input for a key press, or `undefined` for keys the app
 * shouldn't get: lone modifiers, keys being composed (such as accents), and
 * shortcuts with ⌘ or the Windows key, which belong to the browser.
 */
export function keyboardInput(event: KeyboardEvent): string | undefined {
  if (event.isComposing || event.metaKey) return undefined;
  const { key } = event;

  // one character, counting characters outside the BMP (such as emoji) as one
  if ([...key].length === 1) {
    // A character. Shift is already part of it ("A", "?"), and so is AltGr.
    const altGraph = event.getModifierState?.("AltGraph");
    if (event.ctrlKey && !altGraph) return keySequence(`ctrl+${key}`);
    if (event.altKey && !altGraph) return keySequence(`alt+${key}`);
    return key;
  }

  if (!NAMED_KEYS.has(key)) return undefined;
  const modifiers = [
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.shiftKey && "shift",
  ].filter(Boolean);
  return keySequence([...modifiers, key].join("+"));
}

/** Mouse buttons, as terminals number them in SGR mouse reports */
export const mouseButton = {
  left: 0,
  middle: 1,
  right: 2,
  wheelUp: 64,
  wheelDown: 65,
};

/**
 * An SGR mouse report for a cell (counted from 0). `pressed` is false for a
 * release. `moving` marks a drag.
 */
export function mouseInput(
  button: number,
  x: number,
  y: number,
  options: { pressed?: boolean; moving?: boolean } = {},
): string {
  const code = button + (options.moving ? 32 : 0);
  const end = options.pressed === false ? "m" : "M";
  return `\x1b[<${code};${x + 1};${y + 1}${end}`;
}

/** A bracketed paste, as terminals send pasted text */
export function pasteInput(text: string): string {
  return `\x1b[200~${text}\x1b[201~`;
}
