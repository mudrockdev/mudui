# mudtasks

A terminal task manager built with [mudui](../../README.md), the Svelte terminal renderer in this repo.

```
  mudtasks    Tasks │ Stats │ Help                         1/8 done  ██░░░░░░░░░░░░░░
╭─ Progress by list ────────────────────────────────╮ ╭─ By priority ────────────────╮
│ Inbox     ████████▋░░░░░░░░░░░░░░░░░  33%     1/3 │ │  Priority  Open  Done        │
│                                                   │ │ ──────────────────────────── │
│ Work      ░░░░░░░░░░░░░░░░░░░░░░░░░░   0%     0/3 │ │  high         3     0        │
│                                                   │ │  normal       3     1        │
│ Personal  ░░░░░░░░░░░░░░░░░░░░░░░░░░   0%     0/2 │ │  low          1     0        │
╰───────────────────────────────────────────────────╯ ╰──────────────────────────────╯
```

```sh
bun start                    # uses $MUDTASKS_FILE or ~/.local/share/mudtasks/tasks.json
bun start ./my-tasks.json
bun start --help             # all the options
bun test
```

To test `mudui build` with this repository's mudui, the build scripts rebuild the library's `dist/` first and then build mudtasks into `dist/` here:

```sh
bun run build                # an executable for this machine
bun run build:aot            # the same, compiled ahead of time and trimmed
bun run test:aot             # the tests, compiled ahead of time
bun run build:linux          # also build:windows and build:darwin
bun run build:npm            # dist/mudtasks.js, for npm
bun run mudui build --help   # the mudui command itself, with any options
```

For trying things out, the options open a page, list or task right away:

```sh
bun start --sample --page stats        # the sample data (never saved), on the stats page
bun start --sample -l work -o report   # the details of a task in the Work list
bun start -p settings --no-mouse       # leave the mouse to the terminal, to select text
```

Press `?` in the app for all the keys, or ctrl+p for the command palette. You can add, edit, toggle, reorder, prioritise, filter and delete tasks; give them notes, tags, an estimate and a list in the details editor (`o`); browse everything in the outline; and create or delete lists. The mouse works too. Changes are saved automatically, atomically, and again on exit, together with the settings.

mudtasks is also the test ground for mudui: it uses every component and hook in the kit, and is meant to be tried by hand in a real terminal (resize it, make it tiny, flood it with tasks) as well as through its tests.

## What it shows

| File                               | mudui features                                                                                                                                                        |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`                      | `render()`, `waitUntilExit()`                                                                                                                                         |
| `src/cli.ts`                       | `mudui/cli`: an argument, options with `choices`, a negated flag, help text                                                                                           |
| `src/App.svelte`                   | `useInput` shortcuts, `useDialog` (confirm, prompt, alert) + `DialogHost`, `useToast` + `Toaster`, `CommandPalette`                                                   |
| `src/components/Header.svelte`     | `Badge`, `Tabs` (scrolls when narrow), `Spacer`, `ProgressBar`, `useTerminalSize`                                                                                     |
| `src/components/Sidebar.svelte`    | `Panel`, `Select` with hints and `grow`                                                                                                                               |
| `src/components/TaskList.svelte`   | Focusable custom list (`onkeydown`/`onwheel`/`onlayout`), `Scrollbar`, inline `TextInput`, `{@attach}` + `app.focus()`, exported functions                            |
| `src/components/TaskRow.svelte`    | `MouseEvent.localX` hit areas, `Badge` tags, inherited colors                                                                                                         |
| `src/components/TaskEditor.svelte` | `Modal` form: `TextInput`, `TextArea`, `Slider`, `Checkbox`, `RadioGroup`, `MultiSelect`, `Combobox`, `Button`; `ScrollView` with `maxHeight`, one column when narrow |
| `src/components/Outline.svelte`    | `Tree` with `grow`                                                                                                                                                    |
| `src/components/Stats.svelte`      | `ProgressBar`, `Table` with per-cell colors, `BarChart`, `Sparkline`, `Divider`                                                                                       |
| `src/components/Activity.svelte`   | `LogView` with `grow`                                                                                                                                                 |
| `src/components/Settings.svelte`   | `Switch`, `RadioGroup` (row), `Slider`, `Collapsible`, `Checkbox`, `Button`, `Box`, `Text`, bindings into a store                                                     |
| `src/components/Help.svelte`       | `ScrollView` with `grow`, `Collapsible` sections, `Table`                                                                                                             |
| `src/components/StatusBar.svelte`  | `KeyHints`, `Spinner`                                                                                                                                                 |
| `src/lib/tasks.svelte.ts`          | Runes in a `.svelte.ts` module (compiled by the same Bun plugin)                                                                                                      |
| `src/lib/language.ts`              | `mudui/i18n`: `connectParaglide`, the terminal's language, and a Paraglide strategy for the language setting                                                          |
| `tests/language.test.ts`           | Switching the language while the app runs                                                                                                                             |
| `tests/app.test.ts`                | End-to-end tests with `mudui/testing`                                                                                                                                 |
| `tests/cli.test.ts`                | Testing the command line with `exitOverride()` and `configureOutput()`                                                                                                |

## Translations

mudtasks is in English and Turkish, with [Paraglide JS](https://paraglidejs.com) and `mudui/i18n`. It starts in the terminal's language:

```sh
LANG=tr_TR.UTF-8 bun start --sample
```

Settings → Language changes it while the app runs, and the choice is saved with the tasks.

- The messages are in `messages/en.json` and `messages/tr.json`. To add a language, add its file and list it in `project.inlang/settings.json`. The settings page lists it by its own name.
- `bun start` and `bun test` first run `bun run i18n`, which compiles the messages into `src/paraglide/` (generated and not committed).
- `project.inlang/paraglide.config.ts` lists the strategies Paraglide uses to pick the language: the setting, then the terminal, then English. `src/lib/language.ts` defines the first two.
- The message format plugin is installed from npm (`@inlang/plugin-message-format`) rather than loaded from a CDN, so compiling works offline.
- Task titles and list names are your data, so they aren't translated. Neither is the command line help.

## Setup

- `bunfig.toml` preloads `mudui/preload`, which compiles `.svelte` files with Svelte's `experimental.customRenderer` pointing at mudui's renderer.
- Scripts pass `--conditions=mudui-source`, which only matters inside this repo: it resolves `mudui` to its sources rather than `dist/`.
- `svelte.config.ts` tells editors and `svelte-check` that these components use a custom renderer.
