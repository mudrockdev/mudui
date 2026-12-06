import { command } from "mudui/cli";
import pkg from "../package.json" with { type: "json" };
import { VIEWS, type TaskStore, type View } from "./lib/tasks.svelte.ts";

export const cli = command("mudtasks")
  .description(pkg.description)
  .version(pkg.version)
  .argument(
    "[file]",
    "tasks file (default: $MUDTASKS_FILE, or ~/.local/share/mudtasks/tasks.json)",
  )
  .option("-p, --page <page>", "open a page", { choices: VIEWS })
  .option("-l, --list <list>", "select a list (any case)")
  .option(
    "-o, --open <task>",
    "open the details of the first task whose title contains <task>\n(in the --list, if given)",
  )
  .option("--sample", "start with the sample data, and don't save")
  .option("--no-mouse", "leave the mouse to the terminal, to select text")
  .addHelpText(
    "after",
    `Examples:
  mudtasks --sample --page stats       try the stats page on the sample data
  mudtasks --sample -l work -o report  open a task in the Work list

Keys:
  ?       all keys
  ctrl+p  command palette
  q       quit`,
  );

/** What App opens at start */
export interface Start {
  view?: View;
  list?: string;
  /** A task id, opened in the details editor */
  task?: string;
}

/** Resolves the --page, --list and --open options against the loaded tasks; throws if one doesn't match */
export function resolveStart(
  store: TaskStore,
  options: { page?: View; list?: string; open?: string },
): Start {
  const start: Start = { view: options.page };
  if (options.list !== undefined) {
    const wanted = options.list.toLowerCase();
    start.list = store.lists.find((list) => list.toLowerCase() === wanted);
    if (!start.list)
      throw new Error(
        `no list '${options.list}' (lists: ${store.lists.join(", ")})`,
      );
  }
  if (options.open !== undefined) {
    const wanted = options.open.toLowerCase();
    const task = store.tasks.find(
      (task) =>
        (!start.list || task.list === start.list) &&
        task.title.toLowerCase().includes(wanted),
    );
    if (!task)
      throw new Error(
        `no task matching '${options.open}'${start.list ? ` in ${start.list}` : ""}`,
      );
    start.list = task.list;
    start.task = task.id;
  }
  return start;
}
