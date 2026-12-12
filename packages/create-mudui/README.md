# create-mudui

Creates a terminal app with [Svelte](https://svelte.dev) and [mudui](https://www.npmjs.com/package/mudui).

```sh
bun create mudui my-app
cd my-app
bun run dev
```

It asks whether to add translations. Options:

- `--i18n`, `--no-i18n`: add translations with [Paraglide JS](https://paraglidejs.com), or don't, without asking. When the answer can't be asked (no terminal, such as in CI), there are none.
- `--no-install`: skip `bun install`
- `--mudui <spec>`: the mudui version or specifier to depend on

The project contains one component (`src/App.svelte`), its entry point, command line options (`src/cli.ts`, with `mudui/cli`), tests, and the config needed to compile Svelte for the terminal. Nothing else.

With translations, it also has the text in English and Turkish (`messages/`), the inlang project that lists the languages (`project.inlang/`), and `mudui/i18n` set up in `src/main.ts`. The app starts in the terminal's language, `l` switches it, and the scripts compile the messages before running, testing or building.

It builds single executables for Linux, macOS and Windows, and an npm package: `bun run build:npm` bundles everything into one file for `bun publish`, so the package has no runtime dependencies.

MIT © Ufuk Furkan Öztürk
