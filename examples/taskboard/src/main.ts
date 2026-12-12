#!/usr/bin/env bun
/**
 * mudtasks — a terminal task manager built with mudui.
 *
 *   bun start [path/to/tasks.json] [options]    (bun start --help for the options)
 */
import { render } from "mudui";
import App from "./App.svelte";
import { cli, resolveStart } from "./cli.ts";
import { setUpLanguage } from "./lib/language.ts";
import { defaultPath, load, save } from "./lib/storage.ts";
import { sampleData, TaskStore, type Data } from "./lib/tasks.svelte.ts";
import { m } from "./paraglide/messages.js";

const {
  args: [file],
  options,
} = cli.parse();
if (options.sample && file) cli.error("--sample doesn't read or save a file");

const path = options.sample ? undefined : (file ?? defaultPath());
const store = new TaskStore(path ? await load(path) : sampleData());
// before the first message, so it is in the right language
setUpLanguage(store);
store.log(
  path ? m.log_opened({ path, count: store.tasks.length }) : m.log_sample(),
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

if (path) console.log(m.saved_to({ count: store.tasks.length, path }));
