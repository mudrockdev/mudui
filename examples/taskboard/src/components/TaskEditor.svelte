<!--
  Task details: a form in a modal. Edits are kept in local drafts and only
  applied on Save (or ctrl+s), so Escape throws them away.
-->
<script lang="ts">
  import {
    Button,
    Checkbox,
    Combobox,
    Modal,
    MultiSelect,
    RadioGroup,
    ScrollView,
    Slider,
    Spacer,
    TextArea,
    TextInput,
    getTheme,
    useTerminalSize,
    type KeyEvent,
  } from "mudui";
  import { untrack } from "svelte";
  import { formatNumber, priorityName } from "../lib/language.ts";
  import type { Priority, Task, TaskStore } from "../lib/tasks.svelte.ts";
  import { m } from "../paraglide/messages.js";

  let {
    store,
    task,
    onclose,
  }: {
    store: TaskStore;
    task: Task;
    /** Called after saving (`true`) or cancelling (`false`) */
    onclose: (saved: boolean) => void;
  } = $props();

  const theme = getTheme();
  const size = useTerminalSize();
  /** Too narrow for two columns: stack the fields */
  const narrow = $derived(size.columns < 72);

  // the editor is created for one task, so the drafts start from its current values
  const initial = untrack(() => $state.snapshot(task));
  let title = $state(initial.title);
  let notes = $state(initial.notes ?? "");
  let priority = $state<Priority>(initial.priority);
  let tags = $state<string[]>(initial.tags ?? []);
  let estimate = $state(initial.estimate ?? 0);
  let done = $state(initial.done);
  let list = $state(initial.list);

  const priorities = $derived([
    {
      label: priorityName("high"),
      value: "high" as const,
      color: theme.danger,
    },
    { label: priorityName("normal"), value: "normal" as const },
    { label: priorityName("low"), value: "low" as const, color: theme.muted },
  ]);

  function save() {
    if (!title.trim()) return;
    store.update(task.id, {
      title,
      notes: notes.trim() ? notes : undefined,
      priority,
      tags: tags.length ? [...tags] : undefined,
      estimate: estimate || undefined,
      done,
      list,
    });
    onclose(true);
  }

  function onkeydown(event: KeyEvent) {
    if (event.is("ctrl+s")) {
      save();
      event.preventDefault();
      event.stopPropagation();
    }
  }
</script>

<Modal
  title={m.editor_title()}
  width={narrow ? "100%" : 76}
  onclose={() => onclose(false)}
>
  <box gap={1} {onkeydown}>
    <!-- the fields scroll when the terminal is short; the buttons stay put -->
    <ScrollView maxHeight={Math.max(4, size.rows - 8)} focusable={false}>
      <box row={!narrow} gap={narrow ? 1 : 3}>
        <box grow={1}>
          <txt bold>{m.field_title()}</txt>
          <TextInput
            bind:value={title}
            autofocus
            placeholder={m.title_placeholder()}
          />
          {#if !title.trim()}
            <txt color={theme.danger}>{m.title_required()}</txt>
          {/if}
          <txt bold>{m.field_notes()}</txt>
          <TextArea
            bind:value={notes}
            height={5}
            lineNumbers={store.settings.lineNumbers}
            placeholder={m.notes_placeholder()}
            onsubmit={save}
          />
          <Slider
            bind:value={estimate}
            min={0}
            max={8}
            step={0.5}
            label={m.field_estimate()}
            showValue
            format={(v) =>
              v ? m.hours({ hours: formatNumber(v) }) : m.estimate_none()}
          />
          <Checkbox bind:checked={done} label={m.field_done()} />
        </box>
        <box width={narrow ? undefined : 26}>
          <txt bold>{m.field_priority()}</txt>
          <RadioGroup items={priorities} bind:value={priority} />
          <txt bold>{m.field_tags()}</txt>
          <MultiSelect items={store.tags} bind:value={tags} height={4} />
          <txt bold
            >{m.field_list()} <txt color={theme.muted}>({list})</txt></txt
          >
          <Combobox
            items={store.lists}
            value={list}
            placeholder={m.list_placeholder()}
            emptyText={m.no_matches()}
            height={3}
            onselect={(value) => (list = value)}
          />
        </box>
      </box>
    </ScrollView>
    <box row gap={2}>
      <Button label={m.button_save()} variant="primary" onclick={save} />
      <Button label={m.button_cancel()} onclick={() => onclose(false)} />
      <Spacer />
      <txt color={theme.muted} wrap="truncate">{m.editor_keys()}</txt>
    </box>
  </box>
</Modal>
