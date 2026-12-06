# create-mudui

Creates a terminal app with [Svelte](https://svelte.dev) and [mudui](https://www.npmjs.com/package/mudui).

```sh
bun create mudui my-app
cd my-app
bun run dev
```

Options:

- `--no-install`: skip `bun install`
- `--mudui <spec>`: the mudui version or specifier to depend on

The project contains one component (`src/App.svelte`), its entry point, command line options (`src/cli.ts`, with `mudui/cli`), tests, and the config needed to compile Svelte for the terminal. Nothing else.

It builds single executables for Linux, macOS and Windows, and an npm package: `bun run build:npm` bundles everything into one file for `bun publish`, so the package has no runtime dependencies.

MIT © Ufuk Furkan Öztürk
