/**
 * The app's language. Paraglide picks it with the strategies listed in
 * `project.inlang/paraglide.config.ts`, in order:
 *
 * 1. `custom-settings`: the language chosen on the settings page (saved with
 *    the tasks), unless it is "auto".
 * 2. `custom-terminal`: the terminal's language (`LANG` and friends), from
 *    `mudui/i18n`.
 * 3. `baseLocale`: English.
 */
import {
  connectParaglide,
  findLocale,
  terminalLocales,
  type Environment,
} from "mudui/i18n";
import { m } from "../paraglide/messages.js";
import * as runtime from "../paraglide/runtime.js";
import type { Priority, TaskStore, View } from "./tasks.svelte.ts";

export type Locale = runtime.Locale;
export const { locales } = runtime;

let terminal: Locale = runtime.baseLocale;

/**
 * Makes the app follow the language setting of `store` and the terminal.
 * Call it before rendering. Calling it again switches to another store.
 *
 * @param env Where to read the terminal's language from. Default
 *   `process.env`; tests pass their own.
 */
export function setUpLanguage(store: TaskStore, env?: Environment): void {
  terminal =
    findLocale(terminalLocales(env), runtime.toLocale) ?? runtime.baseLocale;
  runtime.defineCustomClientStrategy("custom-settings", {
    // `store.settings` is reactive, so changing the setting redraws the
    // translated text. A saved language this version doesn't have is ignored.
    getLocale: () => runtime.toLocale(store.settings.language),
    // Paraglide calls this with the language it picked at start. Don't save
    // that: the setting would stop following the terminal.
    setLocale: () => {},
  });
  connectParaglide(runtime, { env });
}

/** The language the terminal asks for, or English if it has none we know */
export const terminalLanguage = (): Locale => terminal;

/**
 * Formats a number for the current language: `0.5` is "0,5" in Turkish.
 * It reads the locale, so text that uses it updates when the language changes.
 */
export const formatNumber = (
  value: number,
  options?: Intl.NumberFormatOptions,
): string => new Intl.NumberFormat(runtime.getLocale(), options).format(value);

/** The name of a language in that language, e.g. "Türkçe" for `tr` */
export function languageName(locale: Locale): string {
  const name = new Intl.DisplayNames([locale], { type: "language" }).of(locale);
  return name ? name[0].toLocaleUpperCase(locale) + name.slice(1) : locale;
}

const viewNames: Record<View, () => string> = {
  tasks: m.view_tasks,
  outline: m.view_outline,
  stats: m.view_stats,
  activity: m.view_activity,
  settings: m.view_settings,
  help: m.view_help,
};

/** The name of a page, as on its tab */
export const viewName = (view: View): string => viewNames[view]();

const priorityNames: Record<Priority, () => string> = {
  high: m.priority_high,
  normal: m.priority_normal,
  low: m.priority_low,
};

/** The name of a priority, e.g. "High" */
export const priorityName = (priority: Priority): string =>
  priorityNames[priority]();
