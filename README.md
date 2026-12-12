# mudui

A terminal renderer and UI kit for **Svelte 5**. Write ordinary Svelte components (runes, `{#each}`, `{#if}`, snippets, context, attachments) and render them to the terminal.

mudui is built on Svelte's experimental [custom renderer](https://svelte.dev/docs/svelte/svelte-renderer) API. Components are compiled with `experimental.customRenderer` pointing at mudui's renderer, so Svelte builds a lightweight node tree instead of DOM nodes. mudui then lays that tree out with a small flexbox engine, paints it into a cell buffer, and writes only the changed cells to the terminal.

```
  mudtasks    Tasks │ Stats │ Help                         1/8 done  ██░░░░░░░░░░░░░░
╭─ Lists ──────────────╮╭─ Inbox · 2 open ───────────────────────────────────────────╮
│ ❯ Inbox           2  ││ [ ] Try mudtasks — press ? for help                    !!  │
│   Work            3  ││ [ ] Add a task with n                                      │
│   Personal        2  ││ [✓] Toggle tasks with space                                │
│                      ││                                                            │
╰──────────────────────╯╰────────────────────────────────────────────────────────────╯
 n add  space toggle  e edit  d delete  / filter  ? help  q quit
```

<sub>The example app in [`examples/taskboard`](examples/taskboard), which is built with mudui.</sub>

## Requirements

- [Bun](https://bun.sh) (mudui compiles `.svelte` files with a Bun plugin)
- Svelte `^5.60.0` (custom renderers are experimental in Svelte)

## Quick start

The fastest way is the starter, which creates a small project with a counter component and a test:

```sh
bun create mudui my-app
cd my-app
bun run dev
```

Or set it up by hand:

```sh
bun add mudui svelte
```

**bunfig.toml** registers the plugin that compiles `.svelte` files for the terminal:

```toml
preload = ["mudui/preload"]

[test]
preload = ["mudui/preload"]
```

**Counter.svelte**

```svelte
<script lang="ts">
  import { Button, Panel, useInput, useApp } from "mudui";

  let count = $state(0);
  const app = useApp();

  useInput((event) => {
    if (event.is("q")) app.exit();
  });
</script>

<Panel title="Counter" width={30}>
  <txt>Count: <txt bold color="cyan">{count}</txt></txt>
  <Button
    label="Increment"
    variant="primary"
    autofocus
    onclick={() => count++}
  />
  <txt dim>q to quit</txt>
</Panel>
```

**main.ts**

```ts
import { render } from "mudui";
import Counter from "./Counter.svelte";

const app = render(Counter);
await app.waitUntilExit();
```

Run it:

```sh
bun main.ts
```

> No flags are needed: the `mudui/preload` plugin from `bunfig.toml` makes Svelte load its client runtime, which supports custom renderers. If you see Svelte's `custom_renderer_unavailable_on_server` error, the preload isn't active, so check `bunfig.toml` (or pass `--conditions=svelte-custom-renderer`).

## Primitives

Everything is built from three elements:

| Element    | What it is                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| `<box>`    | A flex container (a column by default). Holds boxes, `<txt>` and loose text.                          |
| `<txt>`    | A block of wrapping text. Nested `<txt>` elements are inline, which is how you style parts of a line. |
| `<bitmap>` | An image from raw pixels (`src`, `fit`). See [Images](#images).                                       |

```svelte
<box row gap={1} padding="0 1" border="round" title="Status" borderColor="gray">
  <txt bold>CPU</txt>
  <box grow={1}></box>
  <txt color={load > 0.8 ? "red" : "green"}>{Math.round(load * 100)}%</txt>
</box>
```

Attribute names are case- and dash-insensitive (`paddingX`, `padding-x`, `paddingx`). You can also use a CSS-like `style` string: `style="border: round; padding: 0 1"`. Attributes win over `style`.

**Layout**: `direction` (`row` | `column`), `row` (shorthand), `gap`, `padding` (`1`, `"1 2"`, `"1 2 3 4"`), `paddingX/Y/Top/Right/Bottom/Left`, `margin*` (same forms), `width`/`height` and their `min`/`max` variants (cells, `"50%"` or `"auto"`), `grow`, `shrink`, `align` (cross axis: `start` | `center` | `end` | `stretch`), `alignSelf`, `justify` (`start` | `center` | `end` | `between` | `around` | `evenly`), `position="absolute"` with `top`/`right`/`bottom`/`left`, `scrollX`/`scrollY`, and `hidden`.

**Decoration**: `border` (`single` | `round` | `double` | `bold` | `dashed` | `ascii`), `borderColor`, `borderDim`, `borderTop`/`Right`/`Bottom`/`Left={false}`, `title`, `titleAlign`, `bg`.

**Text**: `color`, `bg`, `bold`, `dim`, `italic`, `underline`, `inverse`, `strike`. On `<box>`, these are inherited by the text inside. `<txt>` also takes `wrap` (`wrap` | `truncate` | `truncate-start` | `truncate-middle` | `none`), `textAlign`, and `fill`, a string repeated to fill the rest of each line (e.g. `<txt fill="─">`).

**Colors**: names (`red`, `brightBlue`, `gray`), `#rgb`, `#rrggbb`, `rgb(r,g,b)`, 256-color indices, or `default`. Truecolor is downgraded automatically when the terminal doesn't support it, and `NO_COLOR` is respected.

Template text follows HTML whitespace rules: a line break plus indentation in your markup counts as a single space, so formatters like Prettier can rewrap components safely. For a real line break, use an expression: `{'first\nsecond'}`.

Some defaults are tuned for terminals. Children in a column don't shrink (they overflow and are clipped). In a row they shrink, which wraps their text, unless they have a fixed `width`.

A box with `scrollY` (or `scrollX`) that also has `grow` is a viewport: along its parent's main axis it takes its size from the free space, not from its content. That is how scrolling components fill a sized parent (`<ScrollView grow={1}>`, `<LogView grow={1}>`) without pushing what comes after them off screen.

## Events and focus

Event attributes work like in the DOM, with DOM-like event objects that bubble up the tree:

| Event                                          | Object                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `onkeydown`                                    | `KeyEvent`: `key` (`'a'`, `'Enter'`, `'ArrowUp'`, …), `ctrl`, `alt`, `shift`, `is('ctrl+s')`, `printable`    |
| `onclick`, `onmousedown`, `onmouseup`          | `MouseEvent`: `x`, `y`, `localX`, `localY`, `button`                                                         |
| `onwheel`                                      | `WheelEvent`: `deltaY`                                                                                       |
| `onpaste`                                      | `PasteEvent`: `text` (bracketed paste)                                                                       |
| `onfocus`, `onblur`, `onfocusin`, `onfocusout` | `FocusEvent`                                                                                                 |
| `onlayout`                                     | `LayoutEvent`: `width`, `height`, `contentWidth`, `contentHeight`, fired when the element's geometry changes |

Every event has `stopPropagation()` and `preventDefault()`.

- Keys go to the focused element and bubble up. `focusable` elements take focus with Tab / Shift+Tab, or when clicked.
- `autofocus` focuses an element when it first appears. `disabled` removes it from the tab order.
- `trapfocus` keeps focus inside an element while it is rendered (used by `Modal`). When the trap goes away, focus returns to where it was.
- If the focused element is removed, focus goes back to the previously focused element.
- After bubbling, keys go to global handlers registered with `useInput`, most recent first. Unless prevented, Tab moves focus and ctrl+c exits.

Use `bind:this` to get at an element: it binds the `TElement` (e.g. to pass it to `app.focus()`), and resets to `null` when the element is removed. `{@attach}` works too. Other `bind:` directives on elements, transitions and `animate:` aren't available under a custom renderer (a Svelte restriction). Use component props for those (`bind:value` on `TextInput` works fine).

## Components

Every component has a live demo, running in the browser, with its code on [mudui.mudrock.dev/components](https://mudui.mudrock.dev/components).

**Layout and display**

| Component                                             | Purpose                                                                                                                                 |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `Box`, `Text`                                         | Component wrappers around `<box>` / `<txt>`                                                                                             |
| `Panel`                                               | Bordered box with a title; the border lights up while something inside has focus                                                        |
| `Collapsible`                                         | A header that shows or hides its content (Enter, arrows, click)                                                                         |
| `ScrollView`                                          | Scrollable area with a scrollbar: `height`, `grow` or `maxHeight`; keys, wheel, `follow`; scrolls focused children into view            |
| `LogView`                                             | Log output (`height` or `grow`): renders only the visible lines, so it stays fast with thousands; follows the end until you scroll up   |
| `Image`                                               | An image from a file, a URL, bytes or pixels; real pixels where the terminal supports it, half blocks elsewhere (see [Images](#images)) |
| `Badge`, `Divider`, `Spacer`, `KeyHints`, `Scrollbar` | Small pieces                                                                                                                            |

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

## API

```ts
render(Component, {
	props,
	context,
	fullscreen: true, // alternate screen; false renders inline, below the prompt
	mouse: true, // clicks and wheel (default: same as fullscreen)
	exitOnCtrlC: true,
	fps: 60
}): App;
```

`App` has `exit()`, `waitUntilExit()`, `focus(el)`, `focusNext()`, `focusPrevious()`, `focused`, `hitTest(x, y)`, `onKey(handler)`, `onResize(handler)` and `onFrame(handler)` (runs after each frame is written, for animations that should wait until their last frame is on screen).

Inside components, call these during initialisation:

- `useApp()`: the `App`
- `useInput(handler)`: global key handler
- `useTerminalSize()`: reactive `{ columns, rows }`

## Command line

`mudui/cli` parses command line arguments, in the style of [commander](https://www.npmjs.com/package/commander), with no dependencies. The types of options and arguments come from their flags:

```ts
import { command } from "mudui/cli";
import { render } from "mudui";
import App from "./App.svelte";

const { args, options } = command("my-app")
  .description("Opens files")
  .version("1.0.0") // -v, --version
  .argument("[file]", "file to open")
  .option("-d, --debug", "write debug logs")
  .option("-p, --port <port>", "port to listen on", {
    default: 4318,
    parse: Number,
    env: "PORT",
  })
  .option("-l, --level <level>", "log level", { choices: ["info", "debug"] })
  .option("--no-color", "disable colors")
  .parse(); // the process's arguments; prints help for -h, --help
// args: [string | undefined]
// options: { debug: boolean; port: number; level?: "info" | "debug"; color: boolean }

render(App, { props: { file: args[0], ...options } });
```

- Option flags: `-d, --debug` (boolean), `--no-color` (`color`, `true` unless given), `-p, --port <port>` (a value: `-p 80`, `-p80`, `--port=80`), `--log [file]` (an optional value, `true` without one), `--tag <tags...>` (one or more values). `--dry-run` is stored as `dryRun`.
- Option config: `default`, `parse` (converts the value; throw to reject it, the message is shown), `choices`, `env` (read when the option isn't given), `required`.
- Arguments: `<name>` (required), `[name]` (optional), `<name...>` / `[name...]` (the rest), with `default`, `parse` and `choices`.
- `.command(name, description)` adds a subcommand, which has its own arguments, options and `.action((...args, options, command) => {})`. Use `parseAsync()` for async actions, and `command.optsWithGlobals()` for the parent's options too.
- Invalid arguments print an error and exit with code 2; `.error(message)` does the same for checks after parsing. `.addHelpText("after", text)` extends the help.
- In tests, `.exitOverride()` throws a `CommandExit` instead of exiting, and `.configureOutput({ writeOut, writeErr })` captures the output.
- `.configureOutput({ colors: "auto" })` colours the help and errors when the output is a terminal. It's off by default.

### Colours

`colors` from `mudui/cli` styles text for the terminal, in the style of [chalk](https://www.npmjs.com/package/chalk), with Bun's own colour support:

```ts
import { colors, createColors } from "mudui/cli";

console.log(colors.green("✓ built"), "in 1.2s");
console.log(colors.bold.red("error:"), "the file doesn't exist");
console.log(
  colors.color("orange")("any CSS colour"),
  colors.hex("#8b5cf6")("or hex"),
);
console.log(colors.bgRgb(30, 58, 138).white(" info "));

const out = createColors({ level: options.color }); // for a --color / --no-color option
```

- Styles chain (`colors.bold.underline.cyan`) and nest: text after an inner style keeps the outer one.
- Styles: `bold`, `dim`, `italic`, `underline`, `inverse`, `hidden`, `strikethrough` and `overline`. Colours: `black`, `red`, `green`, `yellow`, `blue`, `magenta`, `cyan`, `white` and `gray`, their `…Bright` versions, and `bg…` for each.
- `color()`, `hex()` and `rgb()` take any colour `Bun.color` understands, and `bgColor()`, `bgHex()` and `bgRgb()` do the same for backgrounds. They are toned down to what the terminal shows: 16, 256 or millions of colours.
- `colors` is off when standard output isn't a terminal. It follows `NO_COLOR` and `FORCE_COLOR` (`1`, `2` or `3` for at least 16, 256 or millions of colours). `createColors({ level })` chooses: `true`, `false`, `"16"`, `"256"` or `"truecolor"`, or `createColors({ stream: process.stderr })` checks another output.
- `colors.strip(text)` removes the codes again.

## Building

`mudui build` (from `mudui/build`) compiles the `.svelte` files for the terminal and bundles the app into `dist/`: single executables, which run without Bun installed, or one JavaScript file for npm.

```sh
mudui build                       # an executable for this machine
mudui build linux darwin windows  # cross-compiled: linux-x64, darwin-arm64, windows-x64.exe
mudui build linux-arm64-musl      # any architecture and variant
mudui build npm                   # dist/<name>.js, which runs on Bun, for `bun publish`
mudui build --trim                # leave the parts of Bun the app doesn't use out
```

Executables are named `<name>-<target>` and listed with their SHA-256 hashes in `dist/SHASUMS256.txt`.

**Ahead of time.** `mudui build --aot` uses Bun's new ahead-of-time compiler, which turns the app into machine code. The executable starts faster and is smaller (the starter's counter goes from 109 MB to 81 MB). It's experimental: so far only Bun canary has the compiler, it only builds for the machine it runs on, and type errors stop the build.

**Any Bun.** `--bun` picks the Bun that builds the app: `canary`, `latest`, a release (`1.4.5`), a pull request in Bun's repository (`#12345`), a commit (`3f9a1c2`), or the path of an executable. mudui downloads that build once into its cache, checks its checksum, and runs the build again with it. Your own Bun stays as it is. Pull requests and commits come from Bun's CI, as with Bun's own `bun-pr` tool. Set `GITHUB_TOKEN` if GitHub's rate limit gets in the way.

```sh
mudui build --aot --bun canary
```

**From a script.** Everything the command does is a function you can call and change:

```ts
// build.ts, run with `bun build.ts`
import { build } from "mudui/build";

await build({
  targets: ["linux", "darwin", "windows", "npm"],
  bun: "canary",
  compile: { assets: ["./themes"] }, // any Bun.build compile option
  config: { define: { "process.env.DEBUG": "false" } }, // any Bun.build option
});
```

`bunBuildConfig(options, target)` returns the `Bun.build` config for a target, if you'd rather call `Bun.build` yourself. `parseTarget()`, `installBun()` and `useBun()` are exported too.

## Updates

`mudui/update` checks for new versions of an app and updates executables in place. It's optional: set it up in `main.ts` if you want it.

```ts
import { render } from "mudui";
import { autoUpdate, githubReleases } from "mudui/update";
import pkg from "../package.json" with { type: "json" };
import App from "./App.svelte";

const updates = autoUpdate({
  name: pkg.name,
  version: pkg.version,
  source: githubReleases({ repo: "me/my-app" }),
});

const app = render(App);
await app.waitUntilExit();
await updates.report(); // "my-app was updated from 1.2.0 to 1.2.3. The new version runs next time."
```

- It checks at most once a day (`checkInterval`), in the background, and prints nothing until `report()`, after the app has exited.
- Executables are replaced in place, all or nothing. Apps run by Bun, such as ones installed from npm, are told how to update instead.
- **Major updates are not installed on their own.** A major update is a change of the first number (1.x to 2.0), or of the second before 1.0 (0.3 to 0.4). It is reported instead. Set `allowMajor: true` to install them, or call `updater.install(version, { allowMajor: true })` when the user asks, for example from an `update --major` command.
- Downloads must match a checksum (`requireChecksum`, on by default). Add your own check, such as a signature, with `verify(file, release)`.
- People can turn checks off with the `NO_UPDATE_NOTIFIER` environment variable; they are also off when `CI` is set.

Sources:

- `githubReleases({ repo })`: releases tagged with a version (`v1.2.0`). By default it looks for the files `mudui build` writes: the executable for the machine (`my-app-linux-x64`, or a `.zip` or `.tar.gz` of it) and `SHASUMS256.txt`. `asset` and `checksums` change the names.
- `npmRegistry()`: versions on npm. They can't be installed in place, so people are told the `bun i -g` command.
- `jsonManifest({ url })`: a JSON file on your own server, with a download and checksum per target.
- Your own: any object with `releases()`, returning `{ version, download, checksum }` for each release. `download` can be a URL or a function that returns the bytes, and `checksum` can be `"sha256:…"`, `{ algorithm, hash }` or a function.

For more control, `createUpdater()` gives you `check()`, `install()` and `canInstall`, without the automatic behaviour.

## System tray

`mudui/tray` shows an icon in the system tray: the notification area on Windows, the menu bar on macOS and the panel on Linux desktops. The icon can have a tooltip, react to clicks and open a menu. The `Tray` component shows it while it is mounted:

```svelte
<script lang="ts">
  import { useApp } from "mudui";
  import { Tray } from "mudui/tray";

  const app = useApp();
  let paused = $state(false);
</script>

<Tray
  icon="assets/icon.png"
  tooltip={paused ? "Paused" : "Running"}
  onclick={() => (paused = !paused)}
  menu={[
    { label: "Paused", checked: paused, onclick: () => (paused = !paused) },
    { separator: true },
    { label: "Quit", onclick: () => app.exit() },
  ]}
/>
```

Outside components, `createTray(options)` does the same and returns a handle with `update(changes)` and `close()`.

- The icon can be a path to a PNG file, PNG bytes, or raw RGBA pixels (`{ width, height, pixels }`). 32×32 or 64×64 is a good size.
- Right-click opens the menu. Left-click calls `onclick`, or opens the menu when there is no `onclick`. Menu items can be `disabled`, `checked`, or have their own `items`.
- On Windows and macOS, the terminal UI pauses while the tray menu is open, because the system holds the JavaScript thread until the menu closes. Middle clicks (`onmiddleclick`) don't reach the app on every desktop.
- Clicking the icon can't bring the terminal window to the front, since the terminal app owns the window. The tray is for status and quick actions.
- **Linux** needs a desktop with a StatusNotifierItem tray: KDE Plasma, COSMIC, XFCE, Cinnamon, LXQt and most others. GNOME needs the "AppIndicator and KStatusNotifierItem Support" extension.
- Over SSH or without a desktop session there is no tray: `createTray` rejects, and the component calls `onerror`.
- There are no dependencies. It talks D-Bus on Linux and calls the system libraries through `bun:ffi` on Windows and macOS. Only the code for the current platform is loaded, and only once a tray is created.

## Translations

`mudui/i18n` translates apps with [Paraglide JS](https://paraglidejs.com) and the [inlang message format](https://inlang.com/m/reootnfj/plugin-inlang-messageFormat). It is optional: only install Paraglide if your app needs translations.

`bun create mudui --i18n` starts a new project with all of this set up. For an existing app:

```sh
bun add -d @inlang/paraglide-js
```

Paraglide compiles your messages into typed functions (`m.greeting({ name })`) and keeps track of the locale. mudui adds what a terminal needs: the text on screen updates when the locale changes, and the `custom-terminal` strategy picks the locale from the terminal's language.

The messages live in an inlang project next to `package.json`:

**project.inlang/settings.json**

```json
{
  "$schema": "https://inlang.com/schema/project-settings",
  "baseLocale": "en",
  "locales": ["en", "tr"],
  "modules": [
    "https://cdn.jsdelivr.net/npm/@inlang/plugin-message-format@4/dist/index.js"
  ],
  "plugin.inlang.messageFormat": { "pathPattern": "./messages/{locale}.json" }
}
```

**project.inlang/paraglide.config.ts**

```ts
import { defineConfig } from "@inlang/paraglide-js";

export default defineConfig({
  outdir: "./src/paraglide",
  strategy: ["globalVariable", "custom-terminal", "baseLocale"],
});
```

**messages/en.json** and **messages/tr.json**

```json
{ "greeting": "Hello, {name}!" }
```

```json
{ "greeting": "Merhaba, {name}!" }
```

Compile the messages into `src/paraglide` before running or building the app:

```json
"scripts": {
  "i18n": "bunx --bun paraglide-js compile",
  "dev": "bun run i18n && bun --watch src/main.ts",
  "build": "bun run i18n && mudui build"
}
```

Connect the compiled runtime before rendering, then use the messages in components:

```ts
import { render } from "mudui";
import { connectParaglide } from "mudui/i18n";
import * as runtime from "./paraglide/runtime.js";
import App from "./App.svelte";

connectParaglide(runtime);
render(App);
```

```svelte
<script lang="ts">
  import { Button } from "mudui";
  import { m } from "./paraglide/messages.js";
  import { getLocale, setLocale } from "./paraglide/runtime.js";
</script>

<txt>{m.greeting({ name: "Ada" })}</txt>
<Button
  label="Türkçe"
  onclick={() => setLocale(getLocale() === "tr" ? "en" : "tr")}
/>
```

- The `custom-terminal` strategy reads `LANGUAGE`, `LC_ALL`, `LC_MESSAGES` and `LANG`, the same way gettext does. `tr_TR.UTF-8` matches `tr-TR` first and then `tr`. When none of them are set, as is common on Windows and macOS, it uses the system locale. `LANG=C` means no translation, so the base locale is used.
- `setLocale` redraws every message on screen, and anything else that calls `getLocale()` while rendering, such as `new Intl.NumberFormat(getLocale())`. With `globalVariable` first in the strategy list, the choice lasts until the app exits. To remember it between runs, write a strategy with Paraglide's `defineCustomClientStrategy` that saves it, for example to a config file, and list it first.
- `src/paraglide` is generated JavaScript with type declarations and its own `.gitignore`. Compile it in CI before type checking. While working on translations, `bunx --bun paraglide-js compile --watch` recompiles when a message file changes.
- The settings above download the message format plugin on the first compile and cache it in `project.inlang/cache`. To compile without a network, run `bun add -d @inlang/plugin-message-format` and list `./node_modules/@inlang/plugin-message-format/dist/index.js` in `modules` instead. The path is relative to the folder that contains `project.inlang`. If the plugin can't be loaded, Paraglide still reports success but compiles no messages.
- The few words that mudui's components show on their own can all be replaced, so you can pass translated messages to them: `emptyText` on `Select`, `MultiSelect`, `Combobox` and `Table`; `placeholder` on `Combobox`; `title`, `placeholder` and `emptyText` on `CommandPalette`; `onText` and `offText` on `Switch`; and `title`, `confirmLabel`, `cancelLabel` and `okLabel` in the `useDialog()` options.
- The [taskboard example](examples/taskboard) is translated into Turkish. It has a language setting that is saved with the tasks, written as one more Paraglide strategy in `src/lib/language.ts`.

## Images

The `Image` component shows a picture. `src` can be a file path, an `http(s)` or `file` URL, the bytes of an image file, or raw pixels:

```svelte
<script lang="ts">
  import { Image } from "mudui";
</script>

<Image src="assets/photo.jpg" width={40} alt="A photo" />
```

- Files are read with `loadImage()`, which uses `Bun.Image`: PNG, JPEG, WebP, BMP and GIF (the first frame), plus HEIC, AVIF and TIFF on macOS and Windows (Linux has no system decoder for them). `tests/fixtures/images/` has a sample in every format to try. Images larger than `maxSize` (default 2048 pixels) are scaled down while loading. The `alt` text shows while the file loads, and stays if it can't be read (`onerror` tells you why).
- Without `width` or `height` an image takes its own size in cells, at most the available width. With one of them, the other follows the aspect ratio. With `grow`, it fits into the free space. Unlike other elements, images don't stretch across their parent's cross axis; set `alignSelf="stretch"` if you want that.
- `fit` is `contain` (default: as large as fits), `cover` (fills the box and cuts off the edges) or `fill` (stretched).
- Under the hood, `Image` renders a `<bitmap src={pixels}>`, where `pixels` is `{ width, height, pixels }` with 4 bytes (RGBA) per pixel. You can draw your own pixels the same way. Pass a new object to show new pixels: scaled copies are cached by object.

**How images are drawn.** Every image is first painted into the cells with half blocks (`▀`): each cell shows two pixels, one in the foreground color and one in the background. That works in any terminal with colors, and in tests, inline apps and over SSH. On top of that, terminals with a graphics protocol show real pixels:

| Protocol | Terminals                                        |
| -------- | ------------------------------------------------ |
| kitty    | kitty, Ghostty                                   |
| iTerm2   | iTerm2, WezTerm                                  |
| sixel    | foot, Windows Terminal, Konsole, mlterm, Contour |
| blocks   | everything else, and inside tmux or GNU screen   |

- The protocol is picked from the environment. `MUDUI_IMAGES=kitty|sixel|iterm|blocks` overrides it, and so does `render(App, { images: "blocks" })`. `app.imageProtocol` says which one is in use.
- The app asks the terminal for its cell size in pixels (`CSI 16 t`), so images keep their shape and sixel images get the exact size. Sixel waits for the answer and uses half blocks until then.
- When something is drawn over an image, such as a modal or a toast, the image falls back to half blocks until it is uncovered again. `graphics={false}` keeps an image in half blocks.
- Sixel and iTerm2 images never use the last row of the screen, because drawing there would scroll the terminal. Sixel data is not compressed, and a sixel image always has the full pixel size of its cells, so animations are much heavier there than with kitty.

## 3D

`mudui/three` renders [three.js](https://threejs.org) scenes in the terminal. It is optional: only install three.js if your app needs it.

```sh
bun add three
bun add -d @types/three
```

Terminals have no WebGL, so mudui draws the scene itself: on the GPU through Vulkan when there is one, and on the CPU otherwise. The `ThreeView` component shows it, and keeps it animated:

```svelte
<script lang="ts">
  import * as THREE from "three";
  import { ThreeView } from "mudui/three";

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.z = 3;
  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial({ color: "orange" }),
  );
  scene.add(
    cube,
    new THREE.DirectionalLight("white", 3),
    new THREE.AmbientLight("white", 0.5),
  );
</script>

<ThreeView
  {scene}
  {camera}
  grow={1}
  onframe={(delta) => (cube.rotation.y += delta)}
/>
```

- `ThreeView` fills its box (100% wide, and 16 rows tall unless you set `height` or `grow`). It renders at the pixel size of that box, at most `maxPixels` (default 256,000, about 640×400), and sets a perspective camera's `aspect` to match. `onframe(delta, time)` runs before each frame; `fps` (default 30) and `paused` control the loop.
- The renderers follow three.js's own shading formulas. It supports meshes (also instanced), lines and points; basic, Lambert, Phong, standard, physical, toon, normal and matcap materials with `color`, `map`, `vertexColors`, `emissive`, `opacity`, `alphaTest`, `side`, `flatShading` and `wireframe`; ambient, hemisphere, directional, point and spot lights; fog; and a `Color` background. There are no shadows, environment maps, normal or roughness maps, skinning, morph targets or custom shaders.
- three.js can't load image files outside a browser. Load them with `loadImage()` and turn them into textures with `createTexture(pixels)`.
- `onstats` reports the frame rates, the render size and how long rendering takes, about once a second.

**GPU first, CPU as a fallback.** `GpuRenderer` draws the scene with Vulkan, which mudui calls through `bun:ffi`. There is nothing to install besides your GPU's Vulkan driver. Its shaders port the CPU renderer's code, so both draw the same picture; they only differ by a pixel along the edges of lines and points.

- The benchmark scene takes about 0.6 ms at 640×400 on a desktop GPU, and 6.5 ms with the JavaScript `SoftwareRenderer` (see [Benchmarks](#benchmarks)). In an app with kitty graphics, that is 208 frames per second instead of 98.
- Without a GPU, a software Vulkan driver such as Mesa's llvmpipe draws the scene on every CPU core. It is still several times faster than JavaScript: a scene with every kind of material and light takes 1.3 ms at 640×400, against 10 ms. Without Vulkan at all, `SoftwareRenderer` draws it in JavaScript.
- `gpu={false}` keeps the view off the GPU, and `MUDUI_GPU=off` turns the GPU off for the whole app. `onstats` reports where the scene was drawn in `renderDevice`, and where FSR ran in `fsrDevice`. The Vulkan code is tested on Linux; Windows and macOS (through MoltenVK) should work but haven't been tried yet.
- `GpuRenderer` stores textures with 8 bits per channel, so float textures lose values above 1.
- Pass your own renderer with `renderer={...}`: anything that implements `SceneRenderer`.

**Rendering less, showing more.** Two options trade a little quality for speed. They help most when the scene is drawn on the CPU: on a GPU, drawing is rarely the slow part, and sending the frame to the terminal is.

- `renderScale={0.5}` renders a quarter of the pixels, and `upscaler="fsr"` (the default) scales them up with FSR. On GPUs that can run it, that is **FSR 3**: it shifts each frame by a fraction of a pixel and combines the frames it has seen into a sharper picture, so fine detail comes out closer to a full-size render than any single frame can give. Rendering at 320×200 and scaling up to 640×400 takes about 0.9 ms on a desktop GPU, bringing the frame back to the CPU included.
- FSR 3 needs a hardware GPU with Vulkan 1.2 and subgroup operations (most GPUs from the last ten years have them), the scene drawn by `GpuRenderer`, and a `PerspectiveCamera`. Everywhere else, `"fsr"` uses **FSR 1**: EASU, which upscales along edges so they stay sharp, then RCAS sharpening. `upscaler="fsr1"` always uses FSR 1, and `upscaler="bilinear"` is softer. `sharpness` (0 to 2, default 0.2) sets RCAS for both FSR versions. `onstats` says which upscaler ran in `upscaledWith`, and why FSR 3 didn't in `fsr3Unavailable`.
- FSR 1 runs its own shaders (the MIT-licensed `ffx_fsr1.h`, compiled to SPIR-V) on the GPU too. Scaling up to 640×400 takes about 0.3 ms on a desktop GPU.
- Without a GPU, llvmpipe runs FSR 1's shaders in about 1 ms (FSR 3 skips software drivers like llvmpipe: they are too slow for it to help). Without Vulkan at all, a JavaScript port of FSR 1 takes about 28 ms. That only pays off for scenes that take longer than that to render, so use `bilinear` there, or render at full size.
- `frameGeneration` renders every other frame and generates the frames in between. It adds half a frame of delay. When FSR 3 runs, so does **FSR 3's frame generation**, at any `renderScale`. It finds the motion of the picture with optical flow as well as from the renderer's motion vectors, and makes the frame in between on the GPU in about 2 ms at 640×400, its download included. FSR 3 only makes colors, so mudui runs its last passes a second time, on the alpha, to move transparency along with everything else.
- Everywhere else, frame generation is mudui's own and runs on the CPU. The renderer records each pixel's motion; the in-between frame moves pixels halfway along it, and fills what that uncovers from the older frame. Fast or sudden changes show some smearing. It takes about 18 ms at 640×400 (4 ms at 320×200), so it raises the frame rate only for scenes that take longer to render than that.
- FSR 3's shaders come unchanged from the FidelityFX SDK 1.1.4, under the MIT license (`shaders/ffx/LICENSE.txt`), and mudui runs them through the same Vulkan code as the renderer. Compiled, they add about 600 KB to the package. The JavaScript FSR 1 port follows `ffx_fsr1.h` (its license notice is in `src/lib/three/fsr.ts`).
- `GpuRenderer`, `SoftwareRenderer`, `Fsr3`, `GpuFsr`, `fsrUpscale` and `generateFrame` are exported too, if you want to use them without `ThreeView`.
- The shaders for the renderer and FSR are in `shaders/`. After changing one, `bun run shaders` compiles them again. It needs shaderc, the GLSL compiler library: `libshaderc` on Fedora, `libshaderc1` on Debian and Ubuntu, or the Vulkan SDK.

Try it all with `bun run showcase`, which shows an image next to an animated scene. Its keys switch frame generation, the render scale and graphics, `u` steps through the upscalers (FSR, which is FSR 3 where it can run, then FSR 1 and bilinear), `c` moves rendering and FSR between the GPU and the CPU, and `r` steps the frame rate limit through 30 (the default), 60, 120, 240 and unlimited. It steps through the sample images in `tests/fixtures/images` with `n` and `p`. Pass files or folders to show your own: `bun run showcase ~/photo.jpg ~/Pictures`.

## Testing

`mudui/testing` renders components into a virtual terminal, through the same custom renderer, layout and painting code that runs in a real terminal:

```ts
import { expect, test } from "bun:test";
import { renderTest } from "mudui/testing";
import Counter from "./Counter.svelte";

test("increments", () => {
  const t = renderTest(Counter, { width: 40, height: 6 });
  expect(t.frame()).toContain("Count: 0");

  t.press("Enter"); // keys: 'Tab', 'shift+Tab', 'ctrl+c', 'ArrowUp', ...
  expect(t.frame()).toContain("Count: 1");

  t.clickText("Increment");
  expect(t.frame()).toContain("Count: 2");
  t.unmount();
});
```

The harness also has `type(text)`, `paste(text)`, `click(x, y)`, `wheel(x, y, dir)`, `resize(w, h)`, `find(text)`, `focused()` and `screen()` (cells with styles, e.g. `screen().styleAt(x, y).bold`).

Run tests with `bun test`.

## How it works

```
 .svelte ──(Bun plugin: compile with experimental.customRenderer)──▶ JS that calls the mudui renderer
                                                                       │
 svelte/renderer createRenderer({...})  ◀──────────────────────────────┘
   src/lib/renderer/index.ts: createElement, insert, setAttribute, addEventListener, ...
   src/lib/renderer/nodes.ts: TElement / TText / TComment / TFragment tree, notifies the root on change
                                                                       │
 runtime/app.ts: on change, schedule a frame (≤ fps)                   ▼
   layout.ts ─ flexbox-like layout in whole cells (grow/shrink, align, justify, absolute, scroll)
   paint.ts ── paint into a Screen (cells: grapheme, width, fg, bg, attributes), clipping;
               images become half blocks (renderer/image.ts)
   screen.ts ─ diff against the previous frame → cursor moves + SGR sequences
   graphics.ts  images nothing covers: blank their cells, then draw them with
               kitty, sixel or iTerm2 graphics after the diff
   input.ts ── raw stdin → keys, SGR mouse, bracketed paste → DOM-like events through the tree
```

The plugin (`mudui/plugin`) sets `experimental.customRenderer` to the absolute path of the renderer module, so every component, including mudui's own, imports the same renderer instance. `mount(App, { target, renderer })` from `svelte` does the rest.

## Development

```sh
bun install
bun run test        # library tests (renderer, layout, input, components)
bun run check       # svelte-check
bun run example     # run the example app
bun run showcase    # images and 3D
bun run bench       # benchmarks (see below)
bun run prepack     # build dist/ and lint the package
```

Inside this repo, the example resolves `mudui` to `src/lib` through the `mudui-source` export condition.

### Benchmarks

`bun run bench` renders a set of scenes in a virtual terminal and reports:

- **Frames**: time for one update plus a full render (mean, p50, p99), the resulting `max fps` (1000 / mean), mount time and bytes written per frame.
- **Where frame time goes**: Svelte's update, layout, paint, diff, and the runtime's own per-frame work.
- **Resize**: frames that follow a size change, with the size swept one cell at a time like a drag. A resize _storm_ resizes every 4 ms through the 60 fps scheduler. It reports how stale frames are, how long the screen stays blank after the clear each resize writes, and whether the final frame matches a fresh render at that size.
- **Scheduler**: the refresh rate an app actually gets at `fps` caps of 30, 60, 120 and uncapped, while state changes every millisecond, with frame spacing and CPU use.
- **Images**: `loadImage` on each file in `tests/fixtures/images` (formats this platform can't decode are listed as such), and a picture viewer that shows the next picture every frame, drawn with half blocks and with the sixel, kitty and iTerm2 protocols (`image/` scenarios, plus `resize/image`). Run only these with `--filter image`.
- **3D**: each step of `ThreeView`'s pipeline on its own (drawing the scene on the CPU and on the GPU at the sizes a view uses, FSR 1 on the CPU and on the GPU, FSR 3 with and without its frame generation, bilinear upscaling, mudui's frame generation), and a `ThreeView` running as fast as it can in an app, with different render scales, upscalers and frame generation, on the GPU and on the CPU. Run only these with `--filter three`.

Use `--quick` for shorter runs and `--filter <name>` to pick scenarios. To track regressions, save a run with `--json base.json`, then compare later runs with `--compare base.json`. Terminal emulator speed isn't measured; `bytes/frame` is the proxy for it. The scenes are in `bench/scenes`.

Results from one machine. Frame times depend on the CPU, so compare runs from the same machine:

```text
mudui benchmarks · bun 1.4.5 · AMD Ryzen 7 9700X 8-Core Processor · Intel(R) Arc(tm) B580 Graphics (BMG G21) · linux-x64

Frames (one update + full render; time in ms)

scenario        size    mount   mean    p50    p99   max  max fps  bytes/frame
──────────────  ──────  ─────  ─────  ─────  ─────  ────  ───────  ───────────
counter         80x24   0.425  0.018  0.016  0.035  1.40   55,734           21
dashboard/idle  160x48   3.06  0.190  0.179  0.367  1.26    5,262            0
dashboard       160x48   2.10  0.388  0.369  0.661  4.95    2,580          843
typing          80x24   0.247  0.037  0.034  0.068  2.01   27,130           38
log/10k         120x40   1.87  0.147  0.141  0.255  2.85    6,794         2.0K
list/1k         120x40   10.6   2.23   2.11   4.15  8.47      449         1.7K
grid/full       200x60   5.79   4.59   4.34   9.87  19.8      218        53.6K
image/blocks    120x40   1.17  0.837  0.788   1.49  5.02    1,195        69.1K
image/sixel     120x40   22.8   19.7   19.3   24.4  24.4       51       645.5K
image/kitty     120x40   1.12  0.854  0.812   2.26  2.67    1,171        91.5K
image/iterm     120x40   2.77   1.62   1.57   3.11  3.42      615       114.7K

Where frame time goes (mean ms, share of frame)

scenario            svelte      layout       paint        diff     runtime
──────────────  ──────────  ──────────  ──────────  ──────────  ──────────
counter         0.001   4%  0.003  15%  0.005  26%  0.009  51%  0.001   4%
dashboard/idle  0.000   0%  0.058  30%  0.087  46%  0.035  18%  0.010   5%
dashboard       0.057  15%  0.100  26%  0.105  27%  0.040  10%  0.086  22%
log/10k         0.038  26%  0.029  20%  0.038  26%  0.039  27%  0.003   2%
list/1k         0.017   1%   1.98  87%  0.233  10%  0.051   2%  0.000   0%
grid/full        1.08  22%   2.87  60%  0.279   6%  0.587  12%  0.000   0%
image/blocks    0.002   0%  0.009   1%  0.396  45%  0.473  54%  0.000   0%

Resize (one size change + full render, sweeping the size like a drag; time in ms)

scenario          size            mean    p50    p99   max  max fps  bytes/frame  passes
────────────────  ─────────────  ─────  ─────  ─────  ────  ───────  ───────────  ──────
resize/counter    40x12–80x24    0.016  0.015  0.029  1.78   64,508         1.3K     1.0
resize/dashboard  120x36–160x48  0.504  0.486  0.804  1.98    1,983         8.4K     2.0
resize/log        80x28–120x40   0.132  0.096  0.288  1.41    7,602         4.7K     1.3
resize/list       80x28–120x40    1.82   1.68   3.81  4.92      549         4.3K     1.0
resize/grid       160x48–200x60  0.851  0.715   1.83  2.43    1,174        44.0K     1.2
resize/image      80x28–120x40   0.779  0.779   1.45  3.32    1,284        45.0K     1.0

Image decoding (loadImage from bytes in memory to RGBA pixels; time in ms)

file              file size  pixels                mean    p50   p99   max  megapixels/s
────────────────  ─────────  ───────────────────  ─────  ─────  ────  ────  ────────────
sample.avif            4.6K  no decoder on linux
sample.bmp           288.1K  384x256              0.949  0.876  1.68  1.84         103.6
sample.gif            23.7K  384x256              1.000  0.945  1.64  1.96          98.3
sample.heic            7.5K  no decoder on linux
sample.jpg            15.5K  384x256              0.914  0.861  1.55  1.99         107.6
sample.png            40.3K  384x256              0.968  0.899  1.55  4.06         101.5
sample.tiff           36.5K  no decoder on linux
sample.webp            9.4K  384x256               1.23   1.15  1.82  4.87          79.6
transparent.png       41.6K  384x256              0.973  0.907  1.63  4.64         101.0
transparent.webp      11.4K  384x256               1.61   1.52  2.25  4.54          61.0

3D pipeline (each step on its own; time in ms)

step                                                        size                mean    p50    p99   max  max fps  megapixels/s
──────────────────────────────────────────────────────────  ─────────────────  ─────  ─────  ─────  ────  ───────  ────────────
render on the CPU (half blocks)                             120x78              1.22   1.07   2.39  12.1      817           7.6
render on the CPU (scale 0.5)                               320x200             2.64   2.59   3.25  3.29      379          24.2
render on the CPU (scale 0.75)                              480x300             4.29   4.28   5.21  5.29      233          33.5
render on the CPU (full size)                               640x400             6.40   6.34   7.54  7.54      156          40.0
render on the GPU (half blocks)                             120x78             0.123  0.110  0.514  1.82    8,143          76.2
render on the GPU (scale 0.5)                               320x200            0.226  0.208  0.627  2.00    4,418         282.8
render on the GPU (full size)                               640x400            0.570  0.533   1.22  1.34    1,756         449.5
FSR 1 upscale on the CPU                                    320x200 → 640x400   28.0   28.0   47.4  47.4       36           9.1
FSR 1 upscale on the CPU                                    480x300 → 640x400   28.8   29.3   32.0  32.0       35           8.9
FSR 1 upscale on the GPU                                    320x200 → 640x400  0.342  0.254   2.01  2.24    2,927         749.3
FSR 1 upscale on the GPU                                    480x300 → 640x400  0.471  0.284   2.24  2.64    2,122         543.3
bilinear upscale                                            320x200 → 640x400   1.48   1.43   2.23  2.42      675         172.9
render on the GPU + FSR 3 upscale                           320x200 → 640x400  0.935  0.559   3.46  3.79    1,070         273.9
render on the GPU + FSR 3 upscale + FSR 3 frame generation  320x200 → 640x400   2.70   2.17   4.83  6.38      370          94.7
render on the GPU + FSR 3 frame generation                  640x400             2.64   1.98   5.08  10.5      379          97.0
frame generation (one frame between two)                    320x200             4.30   4.13   6.94  7.15      233          14.9
frame generation (one frame between two)                    640x400             17.5   16.9   20.6  20.6       57          14.7

3D in an app (ThreeView in a 120x40 terminal, no frame cap; drawn and upscaled on Intel(R) Arc(tm) B580 Graphics (BMG G21) unless a row says CPU)

view                                        ran                   rendered at  shown at  frames/s  renders/s    render  cpu  bytes/frame
──────────────────────────────────────────  ────────────────────  ───────────  ────────  ────────  ─────────  ────────  ───  ───────────
half blocks                                 —                     120x78       120x78       455.0      455.0  0.342 ms  35%         9.1K
sixel, scale 0.5 + FSR, frame generation    FSR 3 + FSR 3 frames  314x204      628x408       32.1       16.3  0.831 ms  97%       651.4K
kitty                                       —                     628x408      628x408      208.0      208.0   1.66 ms  53%        83.1K
kitty, scale 0.5 + FSR                      FSR 3                 314x204      628x408      218.1      218.1  0.412 ms  69%       165.1K
kitty, scale 0.5 + FSR 1                    FSR 1                 314x204      628x408      129.9      129.9  0.447 ms  40%       133.3K
kitty, on the CPU                           —                     628x408      628x408       98.2       98.2   6.91 ms  93%        80.8K
kitty, scale 0.5 + FSR, on the CPU          FSR 1                 314x204      628x408       30.0       30.0   2.89 ms  99%       126.3K
kitty, scale 0.5 + bilinear                 bilinear              314x204      628x408      137.8      137.8  0.539 ms  84%        96.5K
kitty, frame generation                     FSR 3 frames          628x408      628x408      219.8      109.9  0.507 ms  59%        85.9K
kitty, scale 0.5 + FSR, frame generation    FSR 3 + FSR 3 frames  314x204      628x408      200.0      100.0  0.471 ms  63%       173.5K
kitty, scale 0.5 + FSR 1, frame generation  FSR 1 + mudui frames  314x204      628x408      101.5       50.5  0.479 ms  53%       133.4K

frames/s: frames written to the terminal, generated ones included. renders/s: frames the renderer drew. ran: what upscaled and generated frames ("FSR" is FSR 3 where it can run).

Resize storm (resize every 4ms through the 60fps scheduler, like dragging a window)

scene      sizes          events/s  frames/s  staleness p50      p99  blank p50      max  blank %  cpu  bytes/frame  settled
─────────  ─────────────  ────────  ────────  ─────────────  ───────  ─────────  ───────  ───────  ───  ───────────  ───────
dashboard  120x36–160x48       231      58.0        17.2 ms  18.0 ms    16.5 ms  18.0 ms      95%  12%         8.7K  ok     
list       80x28–120x40        200      50.0        19.9 ms  21.3 ms    19.5 ms  20.8 ms      97%  23%         4.3K  ok     
grid       160x48–200x60       223      55.5        17.7 ms  19.4 ms    16.8 ms  19.7 ms      94%  16%        44.0K  ok     

staleness: oldest unrendered resize → frame. blank: the clear a resize writes → next frame.

Scheduler (dashboard 160x48, state changes every 1ms)

fps cap  achieved fps  frame interval p50      p99      max  cpu  bytes/frame
───────  ────────────  ──────────────────  ───────  ───────  ───  ───────────
     30          30.0             33.8 ms  38.1 ms  38.1 ms  20%         1.6K
     60          60.2             16.7 ms  17.7 ms  17.9 ms  19%         1.7K
    120         117.2             8.55 ms  9.32 ms  9.42 ms  20%         1.6K
    max         467.0             2.11 ms  3.17 ms  7.37 ms  31%         1.1K
```

## Limitations

- Bun only for now (the compile step is a Bun plugin; the runtime itself only needs Node-compatible streams).
- Character widths use built-in East Asian Width / emoji tables. Exotic grapheme clusters may measure differently than your terminal draws them.
- Mouse support is click, press/release and wheel. There's no drag selection.
- Images use half blocks inside tmux and GNU screen, and in inline apps (`fullscreen: false`). The graphics protocols are picked from environment variables, so a terminal that supports one but isn't recognised needs `MUDUI_IMAGES`.
- 3D is drawn on the CPU. Simple scenes run smoothly at terminal sizes, but it is no match for a GPU.
