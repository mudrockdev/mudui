/**
 * Connects a Paraglide runtime to mudui: picks the terminal's language and
 * re-renders translated text when the locale changes.
 */
import {
  findLocale,
  terminalLocales,
  terminalStrategy,
  type Environment,
} from "./locale.js";

/**
 * The parts of a Paraglide runtime that mudui uses. Pass the generated
 * runtime module itself: `import * as runtime from "./paraglide/runtime.js"`.
 *
 * mudui doesn't import Paraglide. Your app compiles its own runtime with
 * `@inlang/paraglide-js`, and this describes its shape.
 */
export interface ParaglideRuntime<Locale extends string = string> {
  readonly locales: readonly Locale[];
  getLocale(): Locale;
  setLocale(
    locale: Locale,
    options?: { reload?: boolean },
  ): void | Promise<void>;
  toLocale(value: unknown): Locale | undefined;
  overwriteGetLocale(getLocale: () => Locale): void;
  overwriteSetLocale(
    setLocale: (
      locale: Locale,
      options?: { reload?: boolean },
    ) => void | Promise<void>,
  ): void;
  defineCustomClientStrategy(
    name: string,
    handler: {
      getLocale(): string | undefined;
      setLocale(locale: string): void;
    },
  ): void;
}

export interface ConnectParaglideOptions {
  /**
   * Where to read the language variables (`LANG`, `LC_ALL`, …) from.
   * Default `process.env`.
   */
  env?: Environment;
}

/**
 * Counts locale changes. Paraglide's `getLocale` reads it, so every message
 * shown on screen depends on it and updates when it changes.
 */
let localeChanges = $state(0);

/** Runtimes that are already connected, so connecting twice does nothing */
const connected = new WeakSet<object>();

/**
 * Makes a Paraglide runtime work in the terminal. Call it once, before
 * rendering:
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
 * It does two things:
 *
 * - It defines the `custom-terminal` strategy ({@link terminalStrategy}),
 *   which picks the locale from the terminal's language (see
 *   {@link terminalLocales}). Paraglide only uses it if your config lists it,
 *   e.g. `strategy: ["globalVariable", "custom-terminal", "baseLocale"]`.
 * - It makes `setLocale` update the screen. Text from messages (`m.hello()`)
 *   and anything else that calls `getLocale()` while rendering is redrawn in
 *   the new language. In a browser, Paraglide would reload the page instead.
 *
 * Gotchas:
 *
 * - `setLocale` only changes the locale when a strategy can store it. With
 *   `globalVariable` first in the list, it is kept in memory for the rest of
 *   the run. To remember the choice between runs, add a custom strategy that
 *   saves it, for example to a config file.
 * - Connecting the same runtime again does nothing.
 */
export function connectParaglide<Locale extends string>(
  runtime: ParaglideRuntime<Locale>,
  options: ConnectParaglideOptions = {},
): void {
  if (connected.has(runtime)) return;
  connected.add(runtime);

  // The environment doesn't change while the app runs, so read it once
  const terminalLocale = findLocale(
    terminalLocales(options.env),
    runtime.toLocale,
  );
  runtime.defineCustomClientStrategy(terminalStrategy, {
    getLocale: () => terminalLocale,
    // The terminal's language can't be changed from the app
    setLocale() {},
  });

  const getLocale = runtime.getLocale;
  const setLocale = runtime.setLocale;

  // Paraglide stores the locale it resolves first by calling `setLocale`.
  // Resolve it now: done later, inside a component, that call would change
  // state while rendering, which Svelte doesn't allow.
  getLocale();

  runtime.overwriteGetLocale(() => {
    // read it so that whatever called getLocale() runs again when the locale changes
    void localeChanges;
    return getLocale();
  });

  runtime.overwriteSetLocale((locale, setOptions) => {
    const before = getLocale();
    const updateScreen = () => {
      if (getLocale() !== before) localeChanges++;
    };
    // There is no page to reload in a terminal
    const result = setLocale(locale, { ...setOptions, reload: false });
    if (result instanceof Promise) return result.then(updateScreen);
    updateScreen();
  });
}
