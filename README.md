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

## Guides

| Guide                                | What it covers                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| [Primitives](docs/primitives.md)     | `<box>`, `<txt>` and `<bitmap>`: layout, borders, text styles and colors       |
| [Events and focus](docs/events.md)   | Keyboard, mouse and paste events, focus, Tab order and focus traps             |
| [Components](docs/components.md)     | The UI kit: inputs, lists, tables, trees, modals, toasts, dialogs and charts   |
| [Images](docs/images.md)             | The `Image` component, and the kitty, iTerm2, sixel and half block drawing     |
| [3D](docs/3d.md)                     | three.js scenes with `mudui/three`, drawn on the GPU or the CPU, FSR upscaling |
| [Command line](docs/command-line.md) | Parsing arguments and options with `mudui/cli`, and colouring text             |
| [Building](docs/building.md)         | `mudui build`: single executables, cross-compiling and npm packages            |
| [Updates](docs/updates.md)           | Update checks and self-updates with `mudui/update`                             |
| [System tray](docs/tray.md)          | Tray icons with menus with `mudui/tray`                                        |
| [Translations](docs/translations.md) | Translating apps with Paraglide JS and `mudui/i18n`                            |
| [Testing](docs/testing.md)           | Rendering components in a virtual terminal with `mudui/testing`                |
| [How it works](docs/how-it-works.md) | The pipeline from `.svelte` files to the cells on the screen                   |
| [Benchmarks](BENCHMARK.md)           | What `bun run bench` measures, and results from one machine                    |

The API reference for every export is at [mudui.mudrock.dev/api](https://mudui.mudrock.dev/api), and every component has a live demo at [mudui.mudrock.dev/components](https://mudui.mudrock.dev/components).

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

## Development

```sh
bun install
bun run test        # library tests (renderer, layout, input, components)
bun check           # type check with TypeScript 7 (bun check), then svelte-check
bun lint            # lint with Bun's built-in linter
bun run example     # run the example app
bun run showcase    # images and 3D
bun run bench       # benchmarks (see BENCHMARK.md)
bun run prepack     # build dist/ and lint the package
```

Inside this repo, the example resolves `mudui` to `src/lib` through the `mudui-source` export condition.

See [BENCHMARK.md](BENCHMARK.md) for what the benchmarks measure and the latest results.

## Limitations

- Bun only for now (the compile step is a Bun plugin; the runtime itself only needs Node-compatible streams).
- Character widths use built-in East Asian Width / emoji tables. Exotic grapheme clusters may measure differently than your terminal draws them.
- Mouse support is click, press/release and wheel. There's no drag selection.
- Images use half blocks inside tmux and GNU screen, and in inline apps (`fullscreen: false`). The graphics protocols are picked from environment variables, so a terminal that supports one but isn't recognised needs `MUDUI_IMAGES`.
- 3D runs on the GPU through Vulkan, which has only been tried on Linux so far. Without Vulkan, scenes are drawn in JavaScript on the CPU, which is several times slower.
