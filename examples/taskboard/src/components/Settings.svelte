<!-- Preferences, saved with the tasks. -->
<script lang="ts">
  import {
    Box,
    Button,
    Checkbox,
    Collapsible,
    Divider,
    Panel,
    RadioGroup,
    Slider,
    Switch,
    Text,
    getTheme,
  } from "mudui";
  import {
    formatNumber,
    languageName,
    locales,
    terminalLanguage,
    viewName,
  } from "../lib/language.ts";
  import type { SortOrder, TaskStore } from "../lib/tasks.svelte.ts";
  import { m } from "../paraglide/messages.js";

  let {
    store,
    path,
    onreset,
  }: {
    store: TaskStore;
    /** Where the data is saved, if anywhere */
    path?: string;
    /** Asks to replace everything with the sample data */
    onreset: () => void;
  } = $props();

  const theme = getTheme();

  const orders = $derived<Array<{ label: string; value: SortOrder }>>([
    { label: m.order_manual(), value: "manual" },
    { label: m.field_priority(), value: "priority" },
    { label: m.field_title(), value: "title" },
  ]);

  // Each language is named in itself, so people can find their own
  const languages = [
    {
      label: m.language_terminal({
        language: languageName(terminalLanguage()),
      }),
      value: "auto",
    },
    ...locales.map((locale) => ({
      label: languageName(locale),
      value: locale,
    })),
  ];
</script>

<Panel title={viewName("settings")} grow={1} gap={1}>
  <Box>
    <Switch
      bind:checked={store.settings.showDone}
      label={m.setting_show_done()}
      onText={m.switch_on()}
      offText={m.switch_off()}
      autofocus
    />
    <Switch
      bind:checked={store.settings.confirmDelete}
      label={m.setting_confirm_delete()}
      onText={m.switch_on()}
      offText={m.switch_off()}
    />
  </Box>

  <Box>
    <Divider title={m.setting_task_order()} />
    <RadioGroup
      items={orders}
      bind:value={store.settings.sort}
      direction="row"
    />
    <Text color={theme.muted}>{m.reorder_note()}</Text>
  </Box>

  <Box>
    <Divider title={m.setting_language()} />
    <RadioGroup
      items={languages}
      bind:value={store.settings.language}
      direction="row"
    />
  </Box>

  <Box>
    <Divider title={m.setting_saving()} />
    <Slider
      bind:value={store.settings.autosave}
      min={0.2}
      max={5}
      step={0.1}
      width={44}
      label={m.setting_autosave()}
      showValue
      format={(v) =>
        m.seconds({ seconds: formatNumber(v, { minimumFractionDigits: 1 }) })}
    />
  </Box>

  <Collapsible title={m.setting_advanced()}>
    <Checkbox
      bind:checked={store.settings.lineNumbers}
      label={m.setting_line_numbers()}
    />
    <Box row gap={1}>
      <Text color={theme.muted}>{m.setting_data_file()}</Text>
      <Text wrap="truncate-start">{path ?? m.not_saved()}</Text>
    </Box>
    <Button label={m.reset_button()} variant="danger" onclick={onreset} />
  </Collapsible>
</Panel>
