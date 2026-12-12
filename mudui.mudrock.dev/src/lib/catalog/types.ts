/** The groups on the components page, in the order they are shown */
export const groups = [
  "Layout",
  "Input",
  "Data",
  "Feedback",
  "Overlays",
] as const;

export type Group = (typeof groups)[number];

/** One component on the components page */
export interface CatalogEntry {
  /** The component's name, as exported from "mudui" */
  name: string;
  group: Group;
  /** One or two sentences about what it is for */
  description: string;
  /** The demo's file name in `src/lib/demos/`, without `.svelte`. Usually the component's name. */
  demo: string;
  /** The demo's terminal size, in cells */
  width: number;
  height: number;
  /** The keys and clicks that do something in the demo, shown under it */
  tryIt?: string;
}
