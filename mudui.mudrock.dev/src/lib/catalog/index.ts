/**
 * The components on the components page (`/components`), each with a live
 * demo from `src/lib/demos/`. The entries are split by group into the files
 * next to this one.
 *
 * To add a component: write a demo in `src/lib/demos/<Name>.svelte`, as you
 * would write a component in an app (import from "mudui"), and add an entry
 * to its group's file. The page shows the demo's source as the example code,
 * so keep it short and readable.
 */
import { dataComponents } from "./data.ts";
import { feedbackComponents } from "./feedback.ts";
import { inputComponents } from "./input.ts";
import { layoutComponents } from "./layout.ts";
import { overlayComponents } from "./overlays.ts";
import { groups, type CatalogEntry } from "./types.ts";

export { groups, type CatalogEntry, type Group } from "./types.ts";

export const catalog: CatalogEntry[] = [
  ...layoutComponents,
  ...inputComponents,
  ...dataComponents,
  ...feedbackComponents,
  ...overlayComponents,
];

/** The catalog by group, in the order of `groups` */
export const catalogByGroup = groups
  .map((group) => ({
    group,
    entries: catalog.filter((entry) => entry.group === group),
  }))
  .filter(({ entries }) => entries.length > 0);

/** The component's page in the API reference */
export function apiLink(entry: CatalogEntry): string {
  return `/api/variables/mudui.${entry.name}.html`;
}
