import type {
  TrayMenuAction,
  TrayMenuItem,
  TrayMenuSeparator,
} from "./types.js";

/** A menu item with the number the platform uses to tell items apart. */
export interface NumberedItem {
  id: number;
  item: TrayMenuItem;
  children: NumberedItem[];
}

export function isSeparator(item: TrayMenuItem): item is TrayMenuSeparator {
  return "separator" in item && item.separator === true;
}

/**
 * Numbers every item, depth first, starting at 1. Returns the numbered tree
 * and a lookup from number to clickable item.
 */
export function numberMenu(items: TrayMenuItem[]): {
  tree: NumberedItem[];
  actions: Map<number, TrayMenuAction>;
} {
  const actions = new Map<number, TrayMenuAction>();
  let next = 1;
  const visit = (list: TrayMenuItem[]): NumberedItem[] =>
    list.map((item) => {
      const id = next++;
      if (!isSeparator(item)) actions.set(id, item);
      const children =
        !isSeparator(item) && item.items ? visit(item.items) : [];
      return { id, item, children };
    });
  return { tree: visit(items), actions };
}

/**
 * Copies a menu into plain objects and checks it. Reading every property
 * also lets Svelte notice changes deep inside a `$state` menu.
 */
export function copyMenu(items: TrayMenuItem[] | undefined): TrayMenuItem[] {
  if (items === undefined) return [];
  if (!Array.isArray(items))
    throw new TypeError("The tray menu must be an array of items.");
  return items.map((item, index) => {
    if (item && isSeparator(item)) return { separator: true };
    if (!item || typeof item.label !== "string")
      throw new TypeError(
        `Tray menu item ${index + 1} needs a label (or \`separator: true\`).`,
      );
    const copy: TrayMenuAction = { label: item.label };
    if (item.onclick) copy.onclick = item.onclick;
    if (item.disabled) copy.disabled = true;
    if (item.checked !== undefined) copy.checked = item.checked;
    if (item.items) copy.items = copyMenu(item.items);
    return copy;
  });
}

/**
 * Whether two menus look the same: same items, labels, checks and disabled
 * items. Click handlers don't count, since they don't change what is shown.
 */
export function sameMenu(a: TrayMenuItem[], b: TrayMenuItem[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((item, i) => {
    const other = b[i]!;
    if (isSeparator(item) || isSeparator(other))
      return isSeparator(item) && isSeparator(other);
    return (
      item.label === other.label &&
      !item.disabled === !other.disabled &&
      item.checked === other.checked &&
      sameMenu(item.items ?? [], other.items ?? [])
    );
  });
}
