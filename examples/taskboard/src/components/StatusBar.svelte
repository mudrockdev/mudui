<script lang="ts">
  import { KeyHints, Spinner, getTheme } from "mudui";
  import type { View } from "../lib/tasks.svelte.ts";
  import { m } from "../paraglide/messages.js";

  let {
    saving,
    message,
    view,
  }: { saving: boolean; message: string; view: View } = $props();

  const theme = getTheme();
  const hints = $derived<Record<string, string>>(
    view === "tasks"
      ? {
          n: m.hint_add(),
          space: m.hint_toggle(),
          e: m.hint_edit(),
          o: m.hint_details(),
          d: m.hint_delete(),
          "/": m.hint_filter(),
          "ctrl+p": m.hint_commands(),
          q: m.hint_quit(),
        }
      : {
          "1-6": m.hint_views(),
          tab: m.hint_focus(),
          "ctrl+p": m.hint_commands(),
          esc: m.hint_back(),
          q: m.hint_quit(),
        },
  );
</script>

<box row paddingX={1} gap={2}>
  <box grow={1}>
    <KeyHints {hints} />
  </box>
  {#if saving}
    <Spinner label={m.status_saving()} color={theme.muted} />
  {:else if message}
    <txt wrap="truncate" shrink={0} maxWidth="60%" color={theme.success}
      >{message}</txt
    >
  {/if}
</box>
