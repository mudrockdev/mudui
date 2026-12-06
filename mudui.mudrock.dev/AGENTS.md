## Project Configuration

- **Language**: TypeScript
- **Package Manager**: bun
- **Add-ons**: tailwindcss, daisyui, sveltekit-adapter, ai-tools

## About this site

Bun, ESM and TypeScript only, as in the rest of the repository (see "Bun, ESM and TypeScript only" in `../AGENTS.md`). Import local files with their `.ts` extension (`#lib/gallery.ts`).

This is mudui.mudrock.dev, the website for mudui: a terminal renderer and UI kit for Svelte 5. The library lives in the parent directory; see `../AGENTS.md` for the project overview.

The site is a static SvelteKit app (adapter-static, Tailwind, daisyUI). `bun run build` first runs the library's `bun run docs`, which writes the TypeDoc API reference to `static/api/`, so the site serves it at `/api`. `static/api/` is generated: do not edit it by hand.

Look and feel: the site uses the mudrock.dev theme. The daisyUI themes (`mudrock` and `mudrock-dark`), fonts and tokens in `src/routes/layout.css` are copied from the mudrock.dev repository, and its `DESIGN_GUIDE.md` applies here too: British English, sentence case, semantic colour tokens (`bg-primary`, `text-base-content`) instead of hex values. Only the daisyUI components listed in `include` in `layout.css` have styles, so add a component's name there before using it.

Width: pages use the whole screen. `site-container` is up to 120rem wide, and the root font size grows on screens larger than 1920×1080, as on mudrock.dev. Do not cap pages at `max-w-7xl` or similar. On wide screens, put things side by side with flex or grid and add columns (`xl:flex-row`, `2xl:grid-cols-3`); on phones they stack. Only paragraphs get a reading width (`max-w-prose`).

Terminal pictures: the frames on the home page are real mudui output, not mock-ups. `screens/capture.ts` renders scenes with `mudui/testing` and saves them as JSON in `src/lib/screens/`; `TerminalScreen.svelte` draws them. Run `bun run screens` after changing a scene or the library. The terminal palette is the `--term-*` variables in `layout.css`.

Components: the `/components` page shows every component in the library with a live demo and its code. The demos are ordinary mudui components in `src/lib/demos/`, listed in `src/lib/catalog/` (the comment in `catalog/index.ts` explains how to add one). They run in the browser with the real mudui runtime:

- `vite.config.ts` compiles the library's components (`../src/lib/`) and the demos with mudui's custom renderer, and every other component for the DOM. `"mudui"` is an alias for the library's source, and `svelte` is deduplicated, so the library and the site share one Svelte runtime.
- mudui can't run while the site is prerendered (Svelte's server build has no custom renderers), so nothing may import `"mudui"` at the top level of a page or of a DOM component. `LiveTerminal.svelte` loads `src/lib/terminal/run-demo.ts` and the demo with dynamic imports, in the browser only.
- `LiveTerminal.svelte` runs the app against `BrowserTerminal`, draws `app.screen` with `TerminalScreen.svelte` after each frame, and turns keys, clicks, the wheel and pasting into terminal input (`src/lib/terminal/keys.ts`).
- `bun run test:demos` renders every demo headless at its catalog size. Run it after changing a demo or the library.

Gallery: the `/gallery` page lists the projects in `src/lib/gallery.ts`. The comment at the top of that file explains how to add one.

Code samples: highlighted with Shiki while the site is prerendered (`src/lib/server/highlight.ts`, called from `+page.server.ts` load functions), so no highlighter code reaches the browser. Show them with `CodeWindow.svelte`. The colours are the `--shiki-*` variables in `layout.css`.

## Everything should be human readable

Write everything for a person to read: page copy, code, comments and commit messages. Use plain words, short sentences and clear names. See `../AGENTS.md` for the full guideline.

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
