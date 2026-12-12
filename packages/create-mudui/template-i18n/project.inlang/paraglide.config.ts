// Paraglide's compiler options, read by `bun run i18n`
import { defineConfig } from "@inlang/paraglide-js";

export default defineConfig({
  outdir: "./src/paraglide",
  // How the language is picked, in order: the one set with `setLocale` while
  // the app runs, then the terminal's language (LANG), then English.
  strategy: ["globalVariable", "custom-terminal", "baseLocale"],
});
