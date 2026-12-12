<script lang="ts">
  import { Badge, getTheme, type MouseEvent } from "mudui";
  import { formatNumber } from "../lib/language.ts";
  import type { Task } from "../lib/tasks.svelte.ts";
  import { m } from "../paraglide/messages.js";

  let {
    task,
    selected,
    active,
    onselect,
    ontoggle,
  }: {
    task: Task;
    /** The row under the cursor */
    selected: boolean;
    /** Whether the list has focus */
    active: boolean;
    onselect: () => void;
    ontoggle: () => void;
  } = $props();

  const theme = getTheme();
  const highlight = $derived(selected && active);

  function onclick(event: MouseEvent) {
    // clicking the checkbox toggles, anywhere else selects
    if (event.localX <= 3) ontoggle();
    else onselect();
  }
</script>

<box
  row
  {onclick}
  bg={highlight ? theme.accent : selected ? theme.surface : undefined}
  color={highlight ? theme.onAccent : undefined}
>
  <txt
    wrap="none"
    color={highlight ? undefined : task.done ? theme.success : theme.muted}
    >{task.done ? "[✓]" : "[ ]"}{" "}</txt
  >
  <txt
    grow={1}
    wrap="truncate"
    strike={task.done}
    dim={task.done && !highlight}
    bold={selected}>{task.title}</txt
  >
  {#each task.tags ?? [] as tag (tag)}
    <box paddingLeft={1}>
      <Badge
        label={tag}
        color={highlight ? theme.onAccent : theme.border}
        textColor={highlight ? theme.accent : undefined}
      />
    </box>
  {/each}
  {#if task.estimate}
    <txt wrap="none" color={highlight ? undefined : theme.muted}
      >{" "}{m.hours({ hours: formatNumber(task.estimate) })}</txt
    >
  {/if}
  {#if task.notes}
    <txt wrap="none" color={highlight ? undefined : theme.muted}>{" "}✎</txt>
  {/if}
  {#if task.priority === "high"}
    <txt wrap="none" bold color={highlight ? undefined : theme.danger}
      >{" "}!!{" "}</txt
    >
  {:else if task.priority === "low"}
    <txt wrap="none" color={highlight ? undefined : theme.muted}
      >{" "}{m.row_low()}{" "}</txt
    >
  {/if}
</box>
