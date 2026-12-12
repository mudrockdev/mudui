// Used by editors and svelte-check: these components render to the terminal.
// (At runtime, the `mudui/preload` Bun plugin compiles them the same way.)
import type { CompileOptions } from "svelte/compiler";

export default {
  compilerOptions: {
    runes: true,
    experimental: { customRenderer: "mudui/renderer" },
  } satisfies CompileOptions,
};
