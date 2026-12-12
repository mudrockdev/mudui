// Paraglide's compiler options, read by `paraglide-js compile` (`bun run i18n`)
import { defineConfig } from "@inlang/paraglide-js";

export default defineConfig({
  outdir: "./src/paraglide",
  // The language from the settings page, then the terminal's, then English.
  // Both custom strategies are defined in src/lib/language.ts.
  strategy: ["custom-settings", "custom-terminal", "baseLocale"],
});
