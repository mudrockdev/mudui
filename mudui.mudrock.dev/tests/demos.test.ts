/**
 * Renders every demo on the components page in a virtual terminal, at the
 * size the page gives it, so a broken demo fails here instead of in the
 * browser. Run with `bun run test:demos`, which loads mudui's Bun plugin.
 *
 * Set SHOW_DEMOS=1 to print each demo's first frame.
 */
import { describe, expect, test } from "bun:test";
import { renderTest } from "../../src/lib/testing/index.ts";
import type { Component } from "svelte";
import { catalog } from "../src/lib/catalog/index.ts";

describe("demos", () => {
  for (const entry of catalog) {
    test(entry.name, async () => {
      const module = (await import(
        `../src/lib/demos/${entry.demo}.svelte`
      )) as {
        default: Component<any>;
      };
      const t = renderTest(module.default, {
        width: entry.width,
        height: entry.height,
      });
      const frame = t.frame();
      if (process.env.SHOW_DEMOS) console.log(`── ${entry.name} ──\n${frame}`);
      expect(frame.trim()).not.toBe("");
      // press a few keys, as a visitor would, to catch errors in handlers
      t.press("Tab", "Enter", "ArrowDown", "Tab", "Escape");
      t.frame();
      t.unmount();
    });
  }

  test("every demo file has an entry, and every entry has a demo", async () => {
    const files = [
      ...new Bun.Glob("*.svelte").scanSync(
        `${import.meta.dir}/../src/lib/demos`,
      ),
    ];
    const demos = files.map((file) => file.replace(/\.svelte$/, "")).sort();
    expect(demos).toEqual(
      [...new Set(catalog.map((entry) => entry.demo))].sort(),
    );
  });
});
