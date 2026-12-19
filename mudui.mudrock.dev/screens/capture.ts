/**
 * Renders mudui components into a virtual terminal and saves each frame as
 * JSON in `src/lib/screens/`. The site draws these with `TerminalScreen.svelte`,
 * so the pictures on the home page are real mudui output, not mock-ups.
 *
 * Run it with `bun run screens` from this directory after changing a scene or
 * the library. To add a scene, add an entry to `scenes` below.
 *
 * It runs from the repository root, with the mudui Bun plugin preloaded, so
 * that `.svelte` files compile for the terminal (see the `screens` script).
 */
import { screenToData } from "../src/lib/screen-data.ts";
import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import type { Component } from "svelte";
import { renderTest, type TestRenderer } from "../../src/lib/testing/index.ts";
import Counter from "../../tests/fixtures/ReadmeCounter.svelte";
import Taskboard from "../../examples/taskboard/src/App.svelte";
import {
  TaskStore,
  sampleData,
} from "../../examples/taskboard/src/lib/tasks.svelte.ts";

interface Scene {
  /** File name in `src/lib/screens/`, without `.json` */
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each scene has its own props, given in `props`
  component: Component<any>;
  props?: Record<string, unknown>;
  width: number;
  height: number;
  /** Interact with the app before the frame is taken */
  setup?: (t: TestRenderer) => void;
}

const scenes: Scene[] = [
  {
    name: "counter",
    component: Counter,
    width: 32,
    height: 5,
    setup: (t) => t.press("Enter", "Enter", "Enter"),
  },
  {
    name: "taskboard",
    component: Taskboard,
    props: {
      store: new TaskStore(sampleData()),
      save: async () => {},
      autosaveDelay: 0,
    },
    width: 120,
    height: 15,
  },
];

const outDir = join(import.meta.dir, "../src/lib/screens");
await mkdir(outDir, { recursive: true });

for (const scene of scenes) {
  const t = renderTest(scene.component, {
    width: scene.width,
    height: scene.height,
    props: scene.props,
  });
  scene.setup?.(t);
  const data = screenToData(t.screen());
  await writeFile(
    join(outDir, `${scene.name}.json`),
    JSON.stringify(data, null, "\t") + "\n",
  );
  t.unmount();
  console.log(`Saved ${scene.name}.json (${scene.width}×${scene.height})`);
}

process.exit(0);
