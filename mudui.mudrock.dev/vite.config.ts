import tailwindcss from "@tailwindcss/vite";
import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { fileURLToPath } from "url";
import { defineConfig } from "vite";
import { normalizeWhitespace } from "../src/lib/bun/whitespace.ts";

/** The library's source, in the parent directory */
const library = fileURLToPath(new URL("../src/lib/", import.meta.url));
/** The live examples on the components page */
const demos = fileURLToPath(new URL("./src/lib/demos/", import.meta.url));
const renderer = `${library}renderer/index.ts`;

/**
 * The library's components and the demos render to a terminal in the browser
 * (see `LiveTerminal.svelte`), so they compile with mudui's renderer, as they
 * would in an app. Every other component on the site renders to the DOM.
 */
const rendersToTerminal = (filename: string | undefined) =>
  !!filename && (filename.startsWith(library) || filename.startsWith(demos));

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      compilerOptions: {
        // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes("node_modules") ? undefined : true,
      },
      // In the terminal, a line break in text is a real line break, so
      // terminal components get the same whitespace handling as in mudui's Bun plugin
      preprocess: {
        name: "mudui-whitespace",
        markup: ({ content, filename }) =>
          rendersToTerminal(filename)
            ? { code: normalizeWhitespace(content, filename) }
            : undefined,
      },
      dynamicCompileOptions: ({ filename }) =>
        rendersToTerminal(filename)
          ? { experimental: { customRenderer: () => renderer } }
          : undefined,
      adapter: adapter(),
    }),
  ],
  resolve: {
    // demos import "mudui" as apps do; here it's the library's source
    // (`paths` in tsconfig.json does the same for TypeScript)
    alias: [{ find: /^mudui$/, replacement: `${library}index.ts` }],
    // the library's files would otherwise find the parent directory's copy of svelte
    dedupe: ["svelte"],
  },
  server: {
    fs: { allow: [".."] },
  },
});
