## Project Configuration

- **Language**: TypeScript
- **Package Manager**: bun
- **Add-ons**: ai-tools

## Bun, ESM and TypeScript only

We only use Bun, and we only want TypeScript. This applies everywhere in the repository: the library, tests, benchmarks, examples, the `create-mudui` starter and its template, the docs tooling and the website.

- **Bun only.** Run things with `bun`, `bun run`, `bun test` and `bunx`. Do not add Node-specific setups, npm, pnpm or yarn. When a tool would run on Node (for example a package's binary), run it on Bun with `bun --bun x <tool>`.
- **ESM only.** Use `import` and `export`. Never use `require()`, `module.exports` or `__dirname`. Use `import.meta.dir` and `import.meta.path` instead of `__dirname` and `__filename`. Every `package.json` has `"type": "module"`.
- **TypeScript files only.** Write `.ts` files, and `.svelte` files with `<script lang="ts">`. Do not add `.js`, `.mjs`, `.cjs` or `.jsx` files, including config files (`svelte.config.ts`, not `svelte.config.js`) and tool plugins (`docs/svelte-components.ts`). Generated output is the only exception: `dist/`, `build/`, `.svelte-kit/`, the API docs in `mudui.mudrock.dev/static/api/`, and the `paraglide/` folders that Paraglide JS compiles messages into (it only writes JavaScript with `.d.ts` files). Paraglide's own config is a `.ts` file: `project.inlang/paraglide.config.ts`.
- **Built-in modules without `node:`.** Import them by their bare names: `import { tmpdir } from "os"`, `"fs/promises"`, `"path"`, `"url"`. Never write `node:os` and the like. We only support Bun, not Node or Deno.
- **Import specifiers.** Inside `src/lib/`, imports end in `.js` (`./runtime/app.js`) even though the files are `.ts`. That is what the published package in `dist/` needs, so keep it. Everywhere else (tests, examples, the template, the website), import with the real `.ts` extension.

## Bun first, then Node, then a package

When you need something, look for it in this order:

1. **Bun's own APIs**: `Bun.file`, `Bun.write`, `Bun.spawn`, `Bun.Glob`, `Bun.Archive`, `Bun.CryptoHasher`, `Bun.semver`, `Bun.color`, `Bun.stringWidth` and so on.
2. **Node's built-in modules**, which Bun implements (`fs/promises`, `path`, `os`), when Bun has nothing for it.
3. **A popular package**, only when the job is really big, such as a compiler or a parser for a whole language.
4. Otherwise, **write it yourself**. Small helpers don't justify a dependency.

mudui has no runtime dependencies besides Svelte, and adding one needs a good reason.

## About mudui

mudui is a terminal renderer and UI kit for Svelte 5. People write ordinary Svelte components and mudui renders them to the terminal. It is built on Svelte's experimental custom renderer API, and it needs Bun.

How it works: a Bun plugin compiles `.svelte` files with `experimental.customRenderer`. The compiled components build a small node tree instead of DOM nodes. mudui lays that tree out with a flexbox-like engine, paints it into a cell buffer, and writes only the changed cells to the terminal. See `docs/how-it-works.md` for the full pipeline.

Repository layout:

- `src/lib/`: the library, published as `mudui`
  - `renderer/`: the custom renderer, node tree, layout, paint, screen diffing and text measuring
  - `runtime/`: the app loop, input parsing, events, focus, terminals, toasts and dialogs
  - `components/`: the UI kit (`Box`, `Text`, `Button`, `Table`, `TextInput` and the rest)
  - `testing/`: headless test helpers (`mudui/testing`)
  - `cli/`: dependency-free command line parsing (`mudui/cli`)
  - `build/`: builds apps into executables or an npm file, with any Bun version (`mudui/build`)
  - `update/`: update checks and self-updates for apps (`mudui/update`)
  - `tray/`: system tray icons (`mudui/tray`): a D-Bus client on Linux, `bun:ffi` on Windows and macOS
  - `i18n/`: translations with Paraglide JS (`mudui/i18n`). `@inlang/paraglide-js` is an optional peer dependency; mudui never imports it, it works with the runtime that each app compiles
  - `bin/`: the `mudui` command (`mudui build`)
  - `internal/`: helpers shared by `build/` and `update/` (downloads, checksums, archives); not exported
  - `bun/`: the Bun plugin and preload (`mudui/plugin`, `mudui/preload`)
- `tests/`: library tests (`bun run test`)
- `examples/taskboard/`: an example app built with mudui
- `packages/create-mudui/`: the `bun create mudui` starter
- `bench/`: rendering benchmarks (`bun run bench`)
- `docs/`: TypeDoc config, the plugin that documents Svelte component props, and `use-typescript-6.ts`, a preload that makes `svelte-package` and TypeDoc load `typescript-6` (they don't support TypeScript 7 yet)
- `mudui.mudrock.dev/`: the project website, a static SvelteKit site. `bun run build` there also builds the API reference into `/api`.

Useful commands (from the repository root): `bun run test`, `bun check`, `bun lint`, `bun run docs`, `bun run example`, `bun run bench`, `bun run prepack`.

## Everything should be human readable

Write everything for a person to read, not just for a machine to accept. This applies to code, comments, doc comments, the README, the generated API docs, test names, error messages, CLI output, commit messages and pull requests.

- Use plain, simple words and short sentences. Say what something does, not how impressive it is.
- Pick clear, descriptive names. Avoid abbreviations that are not obvious.
- Doc comments on public APIs and component props should explain what the value is for, its default, and any gotchas. They end up in the API reference at mudui.mudrock.dev/api, so write them for users of the library.
- Error messages should say what went wrong and what the person can do about it.
- Keep code easy to follow: small functions, no clever tricks when a simple version works, and a comment when the _why_ is not obvious.
- Do not leave generated-looking filler, placeholder text or unexplained magic values.

---

You are able to use the Svelte MCP server, where you have access to comprehensive Svelte 5 and SvelteKit documentation. Here's how to use the available tools effectively:

## Available Svelte MCP Tools:

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in their project.
