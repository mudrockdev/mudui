/**
 * Loaders for the live demos in `src/lib/demos/`, by file name. They are
 * empty while the site is prerendered: the demos render with mudui, which
 * only runs in the browser.
 */
import type { Component } from "svelte";

/** Demos take no props, or only optional ones */
type DemoModule = { default: Component };

const modules: Record<string, () => Promise<DemoModule>> = import.meta.env.SSR
  ? {}
  : import.meta.glob<DemoModule>("./demos/*.svelte");

export const demoLoaders: Record<string, () => Promise<DemoModule>> =
  Object.fromEntries(
    Object.entries(modules).map(([path, load]) => [
      path.replace(/^.*\/|\.svelte$/g, ""),
      load,
    ]),
  );
