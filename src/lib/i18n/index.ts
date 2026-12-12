/**
 * Translations for mudui apps with [Paraglide JS](https://paraglidejs.com)
 * and the inlang message format. This is optional: only apps that install
 * `@inlang/paraglide-js` use it.
 *
 * Paraglide compiles your messages into functions (`m.hello({ name })`) and
 * owns the locale. mudui adds what a terminal needs on top:
 *
 * - {@link connectParaglide} redraws translated text when the locale
 *   changes, instead of reloading a page as Paraglide does in a browser.
 * - The `custom-terminal` strategy picks the locale from the terminal's
 *   language (`LANG`, `LC_ALL`, …).
 *
 * ```ts
 * import { render } from "mudui";
 * import { connectParaglide } from "mudui/i18n";
 * import * as runtime from "./paraglide/runtime.js";
 * import App from "./App.svelte";
 *
 * connectParaglide(runtime);
 * render(App);
 * ```
 *
 * See `docs/translations.md` in the mudui repository for setting up the inlang
 * project and compiling it.
 *
 * @module mudui/i18n
 */

export {
  connectParaglide,
  type ConnectParaglideOptions,
  type ParaglideRuntime,
} from "./paraglide.svelte.js";
export {
  findLocale,
  terminalLocales,
  terminalStrategy,
  type Environment,
} from "./locale.js";
