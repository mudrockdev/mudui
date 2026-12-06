# {{name}}

A terminal app built with [Svelte](https://svelte.dev) and [mudui](https://www.npmjs.com/package/mudui).

```sh
bun run dev       # run, restarting on changes
bun start         # run
bun start --help  # command line options, defined in src/cli.ts
bun test          # test
bun run format    # format the code

bun run build:linux     # single executables in dist/
bun run build:windows
bun run build:darwin    # Apple Silicon; `bun run build:darwin x64` for Intel
bun run build:npm       # the npm package's CLI, dist/{{name}}.js
```

Edit `src/App.svelte` to get started.

## Publishing

`build:npm` bundles the app, mudui and Svelte into one JavaScript file, so the package has no
runtime dependencies. It runs on [Bun](https://bun.sh), so users install it with:

```sh
bun i -g {{name}}
```

Set `version` in `package.json`, then:

```sh
bun publish     # runs the tests and builds dist/{{name}}.js first
```

Users without Bun can download a single executable from the `build:*` scripts instead.
