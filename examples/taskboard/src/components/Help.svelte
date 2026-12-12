<!-- Keys and tips, in collapsible sections inside a scroll view. -->
<script lang="ts">
  import {
    Collapsible,
    Panel,
    ScrollView,
    Table,
    getTheme,
    type TableColumn,
  } from "mudui";
  import { viewName } from "../lib/language.ts";
  import { m } from "../paraglide/messages.js";

  const theme = getTheme();

  type Row = { key: string; action: string };
  const columns = $derived<TableColumn<Row>[]>([
    { key: "key", title: m.help_key(), width: 14 },
    { key: "action", title: m.help_action(), grow: true },
  ]);
  const tasks = $derived<Row[]>([
    { key: "↑ ↓ / j k", action: m.help_move_cursor() },
    { key: "n / a", action: m.help_add() },
    { key: "space / x", action: m.help_toggle() },
    { key: "Enter / e", action: m.help_edit() },
    { key: "o", action: m.help_details() },
    { key: "p", action: m.help_priority() },
    { key: "J / K", action: m.help_move_task() },
    { key: "d / Del", action: m.help_delete() },
    { key: "/", action: m.help_filter() },
    { key: "c", action: m.help_clear() },
  ]);
  const app = $derived<Row[]>([
    { key: "Tab / S-Tab", action: m.help_focus() },
    { key: "ctrl+p", action: m.help_palette() },
    { key: "N / D", action: m.help_lists() },
    { key: "1 – 6", action: m.help_views() },
    { key: "ctrl+s", action: m.help_save() },
    { key: "q / ctrl+c", action: m.help_quit() },
  ]);
</script>

<Panel title={viewName("help")} grow={1}>
  <ScrollView grow={1}>
    <Collapsible title={viewName("tasks")} open>
      <Table {columns} rows={tasks} height={tasks.length} focusable={false} />
    </Collapsible>
    <Collapsible title={m.help_everywhere()} open>
      <Table {columns} rows={app} height={app.length} focusable={false} />
    </Collapsible>
    <Collapsible title={m.help_mouse()}>
      <txt>{m.help_mouse_text()}</txt>
    </Collapsible>
    <Collapsible title={m.help_about()}>
      <txt
        >{m.help_about_start()}<txt bold color={theme.accent}>mudui</txt
        >{m.help_about_end()}</txt
      >
    </Collapsible>
  </ScrollView>
</Panel>
