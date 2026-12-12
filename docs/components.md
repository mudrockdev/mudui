# Components

Every component has a live demo, running in the browser, with its code on [mudui.mudrock.dev/components](https://mudui.mudrock.dev/components).

**Layout and display**

| Component                                             | Purpose                                                                                                                                   |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `Box`, `Text`                                         | Component wrappers around `<box>` / `<txt>`                                                                                               |
| `Panel`                                               | Bordered box with a title; the border lights up while something inside has focus                                                          |
| `Collapsible`                                         | A header that shows or hides its content (Enter, arrows, click)                                                                           |
| `ScrollView`                                          | Scrollable area with a scrollbar: `height`, `grow` or `maxHeight`; keys, wheel, `follow`; scrolls focused children into view              |
| `LogView`                                             | Log output (`height` or `grow`): renders only the visible lines, so it stays fast with thousands; follows the end until you scroll up     |
| `Image`                                               | An image from a file, a URL, bytes or pixels; real pixels where the terminal supports it, half blocks elsewhere (see [Images](images.md)) |
| `Badge`, `Divider`, `Spacer`, `KeyHints`, `Scrollbar` | Small pieces                                                                                                                              |

**Inputs**

| Component            | Purpose                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Button`             | `label`, `onclick`, `variant` (`default` / `primary` / `success` / `danger` / `warning`), `disabled`                                                   |
| `TextInput`          | Single line: `bind:value`, `placeholder`, `prefix`, `mask`, `maxLength`, `onsubmit`, `oncancel`. Emacs-style editing keys, paste, horizontal scrolling |
| `TextArea`           | Multi-line editor: `bind:value`, `height`, `lineNumbers`, `insertTabs`; scrolls both ways; ctrl+s or alt+Enter submits                                 |
| `Checkbox`, `Switch` | `bind:checked`, `label`, `onchange`                                                                                                                    |
| `RadioGroup`         | One of several: `items`, `bind:value`, `direction`                                                                                                     |
| `Slider`             | `bind:value`, `min`, `max`, `step`; arrows, PageUp/Down, click on the track, wheel                                                                     |

**Lists and pickers**

| Component     | Purpose                                                                                                                                          |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Select`      | A scrolling list: `items`, `bind:value`, `height` or `grow`, `onchange`, `onselect`; disabled items and hints                                    |
| `MultiSelect` | Checklist: `bind:value` (array); space toggles, `a` toggles all                                                                                  |
| `Combobox`    | Search-as-you-type with fuzzy matching and highlighted matches                                                                                   |
| `Tabs`        | `items`, `bind:value`; arrows, numbers and clicks; scrolls (with `‹ ›`) to keep the active tab whole when they don't fit                         |
| `Table`       | `columns` (`width`, `grow`, `align`, `format`, `color`), `rows`, `bind:selected`, `onselect`                                                     |
| `Tree`        | Expandable tree with connecting lines: `nodes`, `bind:selected`, `bind:expanded`, `height` or `grow`; arrows open/close and move to parent/child |

List items can be `{ label, value, hint?, disabled?, color? }` objects or plain strings.

**Overlays**

| Component                    | Purpose                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `Modal`                      | Centered dialog: traps focus, closes on Escape, shadows global key handlers                     |
| `CommandPalette`             | Fuzzy-searchable list of `{ label, run, group?, shortcut? }` commands in a modal                |
| `Toaster` + `useToast()`     | Notifications: `toast('Saved')`, `toast.error('Failed', { title, duration })`; click to dismiss |
| `DialogHost` + `useDialog()` | `await confirm('Delete?')`, `await prompt('Name?')`, `await alert('Done')`                      |

Overlays are positioned absolutely, so render `Modal`, `CommandPalette`, `Toaster` and `DialogHost` directly inside your root `<box>`.

```svelte
<script lang="ts">
  import { Button, DialogHost, Toaster, useDialog, useToast } from "mudui";

  const dialog = useDialog();
  const toast = useToast();

  async function remove() {
    if (await dialog.confirm("Delete everything?", { danger: true }))
      toast.success("Deleted");
  }
</script>

<box height="100%">
  <Button label="Delete" variant="danger" onclick={remove} />
  <Toaster />
  <DialogHost />
</box>
```

**Charts**

| Component     | Purpose                                               |
| ------------- | ----------------------------------------------------- |
| `ProgressBar` | Smooth (⅛-cell) progress bar with optional percentage |
| `Spinner`     | Animated spinner with several styles                  |
| `Sparkline`   | `▁▂▃▅▇` mini chart of recent values                   |
| `BarChart`    | Labelled horizontal bars with values                  |

Colors come from a theme: `setTheme({ accent: 'magenta' })` in a component changes it for everything below it. The fuzzy matcher is exported too (`fuzzyMatch`, `highlight`).
