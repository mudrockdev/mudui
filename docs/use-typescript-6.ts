/**
 * Preload that makes `import "typescript"` load TypeScript 6 (`typescript-6`).
 *
 * The repository type checks with TypeScript 7, so `typescript` is version 7.
 * TypeScript 7 has no compiler API like `ts.createProgram`, and two tools still
 * need that API:
 *
 * - `svelte-package`, which writes the `.d.ts` files in `dist/` (through
 *   svelte2tsx, which refuses TypeScript 7)
 * - TypeDoc, which builds the API reference (it supports TypeScript up to 6.0)
 *
 * Both import `typescript` by name, so the `prepack` and `docs` scripts run them
 * with this preload:
 *
 * ```sh
 * bun --preload ./docs/use-typescript-6.ts node_modules/.bin/typedoc
 * ```
 *
 * Remove this file and the `typescript-6` dev dependency once both tools
 * support TypeScript 7.
 */
import { plugin } from "bun";

const typescript6 = Bun.resolveSync("typescript-6", import.meta.dir);

plugin({
  name: "use-typescript-6",
  setup(build) {
    build.onResolve({ filter: /^typescript$/ }, () => ({ path: typescript6 }));
  },
});
