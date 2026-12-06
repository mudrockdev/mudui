import { expect, test } from "bun:test";
import { CommandExit } from "mudui/cli";
import { cli, resolveStart } from "../src/cli.ts";
import { TaskStore, sampleData } from "../src/lib/tasks.svelte.ts";

const output: string[] = [];
cli.exitOverride().configureOutput({
  writeOut: (text) => output.push(text),
  writeErr: (text) => output.push(text),
});

test("options", () => {
  expect(cli.parse([]).options).toEqual({ sample: false, mouse: true });
  expect(
    cli.parse(["tasks.json", "-p", "stats", "-l", "work", "--no-mouse"]),
  ).toEqual({
    args: ["tasks.json"],
    options: { page: "stats", list: "work", sample: false, mouse: false },
  });
  output.length = 0;
  expect(() => cli.parse(["--page", "nope"])).toThrow(CommandExit);
  expect(output.join("")).toContain(
    "choose from tasks, outline, stats, activity, settings, help",
  );
});

test("resolving the page, list and task", () => {
  const store = new TaskStore(sampleData());
  const id = (title: string) => store.tasks.find((t) => t.title === title)!.id;

  expect(resolveStart(store, {})).toEqual({ view: undefined });
  expect(resolveStart(store, { page: "help", list: "WORK" })).toEqual({
    view: "help",
    list: "Work",
  });
  expect(resolveStart(store, { open: "bank" })).toEqual({
    view: undefined,
    list: "Personal",
    task: id("Call the bank"),
  });
  // the first match, within --list when given
  expect(resolveStart(store, { open: "a" }).list).toBe("Inbox");
  expect(resolveStart(store, { list: "work", open: "a" }).task).toBe(
    id("Write the quarterly report"),
  );

  expect(() => resolveStart(store, { list: "Home" })).toThrow(
    "no list 'Home' (lists: Inbox, Work, Personal)",
  );
  expect(() => resolveStart(store, { list: "inbox", open: "bank" })).toThrow(
    "no task matching 'bank' in Inbox",
  );
});
