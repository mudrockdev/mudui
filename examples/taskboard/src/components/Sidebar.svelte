<script lang="ts">
  import { Panel, Select } from "mudui";
  import type { TaskStore } from "../lib/tasks.svelte.ts";
  import { m } from "../paraglide/messages.js";

  let { store, list = $bindable() }: { store: TaskStore; list: string } =
    $props();

  const items = $derived(
    store.lists.map((name) => {
      const open = store.openCount(name);
      return { label: name, value: name, hint: open ? String(open) : "" };
    }),
  );
</script>

<Panel title={m.lists_title()} width={24}>
  <Select {items} bind:value={list} grow={1} />
</Panel>
