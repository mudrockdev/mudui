<script lang="ts">
  import { Badge, ProgressBar, Spacer, Tabs, useTerminalSize } from "mudui";
  import { viewName } from "../lib/language.ts";
  import { VIEWS, type TaskStore, type View } from "../lib/tasks.svelte.ts";
  import { m } from "../paraglide/messages.js";

  let { store, view = $bindable() }: { store: TaskStore; view: View } =
    $props();

  const size = useTerminalSize();
  const total = $derived(store.tasks.length);
  const done = $derived(store.doneCount);

  const tabs = $derived(
    VIEWS.map((value) => ({ label: viewName(value), value })),
  );
</script>

<box row gap={2} paddingX={1}>
  <Badge label="mudtasks" />
  <Tabs items={tabs} bind:value={view} />
  <Spacer />
  <txt wrap="none" shrink={0}>{m.header_done({ done, total })}</txt>
  {#if size.columns >= 100}
    <ProgressBar value={done} max={total || 1} width={16} />
  {/if}
</box>
