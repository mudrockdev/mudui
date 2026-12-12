<script lang="ts">
  import {
    CommandPalette,
    DialogHost,
    Toaster,
    useApp,
    useDialog,
    useInput,
    useToast,
    type Command,
  } from "mudui";
  import { untrack } from "svelte";
  import type { Start } from "./cli.ts";
  import { viewName } from "./lib/language.ts";
  import { m } from "./paraglide/messages.js";
  import Activity from "./components/Activity.svelte";
  import Header from "./components/Header.svelte";
  import Help from "./components/Help.svelte";
  import Outline from "./components/Outline.svelte";
  import Settings from "./components/Settings.svelte";
  import Sidebar from "./components/Sidebar.svelte";
  import Stats from "./components/Stats.svelte";
  import StatusBar from "./components/StatusBar.svelte";
  import TaskEditor from "./components/TaskEditor.svelte";
  import TaskList from "./components/TaskList.svelte";
  import {
    sampleData,
    VIEWS,
    type Data,
    type Task,
    type TaskStore,
    type View,
  } from "./lib/tasks.svelte.ts";

  let {
    store,
    save,
    path,
    autosaveDelay,
    start = {},
  }: {
    store: TaskStore;
    /** Persists the data; called (debounced) whenever something changes */
    save: (data: Data) => Promise<void>;
    /** Where `save` writes, shown in the settings */
    path?: string;
    /** Overrides the autosave delay from the settings (ms) */
    autosaveDelay?: number;
    /** The page, list and task to open at start (from the command line) */
    start?: Start;
  } = $props();

  const app = useApp();
  const toast = useToast();
  const dialog = useDialog();

  const initial = untrack(() => ({
    ...start,
    task: start.task ? store.tasks.find((t) => t.id === start.task) : undefined,
  }));

  let view = $state<View>(initial.view ?? "tasks");
  let list = $state(initial.list ?? "");
  let saving = $state(false);
  /** A short status message for small things (toasts are for bigger news) */
  let message = $state("");
  /** The task open in the details editor */
  let details = $state<Task | null>(initial.task ?? null);
  let palette = $state(false);
  /** A task for the task list to move its cursor to */
  let reveal = $state<string | null>(initial.task?.id ?? null);
  let task_list: ReturnType<typeof TaskList> | undefined = $state();

  let message_timer: ReturnType<typeof setTimeout> | undefined;
  function flash(text: string) {
    message = text;
    clearTimeout(message_timer);
    message_timer = setTimeout(() => (message = ""), 3000);
  }

  // autosave: whenever the data changes, save after a short pause
  /** The last saved JSON (initially, what was loaded) */
  let saved: string | null = null;
  let save_timer: ReturnType<typeof setTimeout> | undefined;

  async function save_now() {
    clearTimeout(save_timer);
    const data = store.toJSON();
    const json = JSON.stringify(data);
    saving = true;
    try {
      await save(data);
      saved = json;
      return true;
    } catch (error) {
      const message = m.save_failed({ error: (error as Error).message });
      store.log(message, "error");
      toast.error(message, { duration: 6000 });
      return false;
    } finally {
      saving = false;
    }
  }

  $effect(() => {
    const json = JSON.stringify(store.toJSON());
    saved ??= json;
    if (json === saved) return;
    clearTimeout(save_timer);
    save_timer = setTimeout(
      save_now,
      autosaveDelay ?? store.settings.autosave * 1000,
    );
  });

  $effect(() => () => {
    clearTimeout(save_timer);
    clearTimeout(message_timer);
  });

  // select the first list, and keep the selection valid when lists are removed
  $effect.pre(() => {
    if (!store.lists.includes(list)) list = store.lists[0];
  });

  function go(to: View) {
    view = to;
  }

  async function delete_task(task: Task) {
    if (store.settings.confirmDelete) {
      const ok = await dialog.confirm(
        m.delete_task_question({ title: task.title }),
        {
          title: m.delete_task_title(),
          confirmLabel: m.button_delete(),
          cancelLabel: m.button_cancel(),
          danger: true,
        },
      );
      if (!ok) return;
    }
    store.remove(task.id);
    toast(m.task_deleted({ title: task.title }));
  }

  async function new_list() {
    const name = await dialog.prompt(m.new_list_question(), {
      title: m.new_list_title(),
      placeholder: m.new_list_placeholder(),
    });
    if (name === null) return;
    const added = store.addList(name);
    if (!added) {
      toast.warning(
        name.trim()
          ? m.list_exists({ name: name.trim() })
          : m.list_needs_name(),
      );
      return;
    }
    list = added;
    view = "tasks";
    toast.success(m.list_created({ name: added }));
  }

  async function delete_list() {
    if (store.lists.length <= 1) {
      await dialog.alert(m.last_list(), {
        title: m.delete_list_title(),
        okLabel: m.button_ok(),
      });
      return;
    }
    const name = list;
    const count = store.tasksIn(name).length;
    const ok = await dialog.confirm(m.delete_list_question({ name, count }), {
      title: m.delete_list_title(),
      confirmLabel: m.button_delete(),
      cancelLabel: m.button_cancel(),
      danger: true,
    });
    if (!ok) return;
    store.removeList(name);
    toast(m.list_deleted({ name }));
  }

  async function reset() {
    const ok = await dialog.confirm(m.reset_question(), {
      title: m.button_reset(),
      confirmLabel: m.button_reset(),
      cancelLabel: m.button_cancel(),
      danger: true,
    });
    if (!ok) return;
    store.load(sampleData());
    store.log(m.reset_done(), "delete");
    toast.warning(m.reset_done());
  }

  async function save_and_tell() {
    if (await save_now()) toast.success(m.saved());
  }

  /** Runs a task-list command, switching to the task view first */
  function in_tasks(run: (list: ReturnType<typeof TaskList>) => void) {
    return () => {
      view = "tasks";
      // the task list mounts with the view; run once it exists
      queueMicrotask(() => task_list && run(task_list));
    };
  }

  const commands = $derived<Command[]>([
    {
      group: m.group_task(),
      label: m.command_add(),
      shortcut: "n",
      run: in_tasks((l) => l.startAdding()),
    },
    {
      group: m.group_task(),
      label: m.command_details(),
      shortcut: "o",
      run: in_tasks((l) => l.openDetails()),
    },
    {
      group: m.group_task(),
      label: m.command_toggle(),
      shortcut: "space",
      run: in_tasks((l) => l.toggleCurrent()),
    },
    {
      group: m.group_task(),
      label: m.command_filter(),
      shortcut: "/",
      run: in_tasks((l) => l.startFiltering()),
    },
    {
      group: m.group_task(),
      label: m.command_clear(),
      shortcut: "c",
      run: in_tasks((l) => l.clearDone()),
    },
    {
      group: m.group_list(),
      label: m.new_list_title(),
      shortcut: "N",
      run: new_list,
    },
    {
      group: m.group_list(),
      label: m.command_delete_list(),
      shortcut: "D",
      run: delete_list,
    },
    ...VIEWS.map((to, i) => ({
      group: m.group_go(),
      label: viewName(to),
      shortcut: String(i + 1),
      disabled: view === to,
      run: () => go(to),
    })),
    {
      group: m.group_settings(),
      label: store.settings.showDone
        ? m.command_hide_done()
        : m.command_show_done(),
      run: () => (store.settings.showDone = !store.settings.showDone),
    },
    ...(
      [
        ["manual", m.command_sort_manual],
        ["priority", m.command_sort_priority],
        ["title", m.command_sort_title],
      ] as const
    ).map(([sort, label]) => ({
      group: m.group_settings(),
      label: label(),
      disabled: store.settings.sort === sort,
      run: () => (store.settings.sort = sort),
    })),
    {
      group: m.group_app(),
      label: m.command_save(),
      shortcut: "ctrl+s",
      run: save_and_tell,
    },
    { group: m.group_app(), label: m.command_reset(), run: reset },
    {
      group: m.group_app(),
      label: m.command_quit(),
      shortcut: "q",
      run: () => app.exit(),
    },
  ]);

  useInput((event) => {
    const number = VIEWS[Number(event.key) - 1];
    if (event.is("q")) app.exit();
    else if (event.is("ctrl+p")) palette = true;
    else if (event.is("?")) view = view === "help" ? "tasks" : "help";
    else if (number && !event.ctrl && !event.alt) view = number;
    else if (event.is("N")) new_list();
    else if (event.is("D") && view === "tasks") delete_list();
    else if (event.is("ctrl+s")) save_and_tell();
    else if (event.key === "Escape" && view !== "tasks") view = "tasks";
    else return;
    event.preventDefault();
  });
</script>

<box height="100%">
  <Header {store} bind:view />

  {#if view === "tasks"}
    <box row grow={1}>
      <Sidebar {store} bind:list />
      <TaskList
        bind:this={task_list}
        {store}
        {list}
        bind:reveal
        ondelete={delete_task}
        ondetails={(task) => (details = task)}
        onstatus={flash}
      />
    </box>
  {:else if view === "outline"}
    <Outline
      {store}
      onopen={(task) => {
        list = task.list;
        view = "tasks";
        reveal = task.id;
      }}
    />
  {:else if view === "stats"}
    <Stats {store} />
  {:else if view === "activity"}
    <Activity {store} />
  {:else if view === "settings"}
    <Settings {store} {path} onreset={reset} />
  {:else}
    <Help />
  {/if}

  <StatusBar {saving} {message} {view} />

  {#if details}
    <TaskEditor
      {store}
      task={details}
      onclose={(saved) => {
        if (saved && details)
          toast.success(m.task_saved({ title: details.title }));
        details = null;
      }}
    />
  {/if}
  {#if palette}
    <CommandPalette
      {commands}
      title={m.palette_title()}
      placeholder={m.palette_placeholder()}
      emptyText={m.no_matches()}
      onclose={() => (palette = false)}
    />
  {/if}
  <DialogHost />
  <Toaster />
</box>
