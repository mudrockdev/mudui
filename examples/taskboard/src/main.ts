#!/usr/bin/env bun
/**
 * mudtasks — a terminal task manager built with mudui.
 *
 *   bun start [path/to/tasks.json] [options]    (bun start --help for the options)
 */
import { render } from "mudui";
import App from "./App.svelte";
import { cli, resolveStart } from "./cli.ts";
import { defaultPath, load, save } from "./lib/storage.ts";
import { sampleData, TaskStore, type Data } from "./lib/tasks.svelte.ts";

const {
  args: [file],
  options,
} = cli.parse();
if (options.sample && file) cli.error("--sample doesn't read or save a file");

const path = options.sample ? undefined : (file ?? defaultPath());
const store = new TaskStore(path ? await load(path) : sampleData());
store.log(
  path
    ? `Opened ${path} (${store.tasks.length} tasks)`
    : "Started with the sample data, which isn't saved",
);

let start;
try {
  start = resolveStart(store, options);
} catch (error) {
  cli.error((error as Error).message);
}

const app = render(App, {
  props: {
    store,
    path,
    start,
    save: async (data: Data) => {
      if (path) await save(path, data);
    },
  },
  mouse: options.mouse,
});

try {
  await app.waitUntilExit();
} finally {
  // whatever happens, don't lose the last changes
  if (path) await save(path, store.toJSON());
}

if (path) console.log(`Saved ${store.tasks.length} tasks to ${path}`);
