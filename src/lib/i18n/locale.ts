/**
 * Reads the user's language from the terminal environment.
 *
 * Browsers expose `navigator.languages`, but terminal programs get the
 * language from environment variables instead, in the POSIX format
 * (`tr_TR.UTF-8`). Paraglide has no strategy for that, so mudui reads them
 * here and converts them to BCP 47 tags (`tr-TR`).
 */

/**
 * The name of the Paraglide strategy that reads the terminal's language,
 * defined by `connectParaglide`. Put it in the `strategy` list of your
 * Paraglide config to use it.
 */
export const terminalStrategy = "custom-terminal";

/** Environment variables, as in `process.env` */
export type Environment = Record<string, string | undefined>;

/**
 * The user's preferred languages as BCP 47 tags, most preferred first, e.g.
 * `["tr-TR"]` for `LANG=tr_TR.UTF-8`.
 *
 * The variables are read in the order gettext uses: `LC_ALL`, then
 * `LC_MESSAGES`, then `LANG` decide the locale. When that locale is set and
 * isn't `C` or `POSIX`, the colon-separated list in `LANGUAGE` comes first.
 *
 * When none of them name a language, as is common on Windows and macOS, it
 * falls back to the system locale that `Intl` reports. With `LANG=C` the list
 * is empty, which means "no translation".
 */
export function terminalLocales(env: Environment = process.env): string[] {
  const locale = env.LC_ALL || env.LC_MESSAGES || env.LANG;

  if (locale && isPosixLocale(locale)) return [];
  if (!locale) return [Intl.DateTimeFormat().resolvedOptions().locale];

  const names = [...(env.LANGUAGE?.split(":") ?? []), locale];
  const tags = names
    .filter((name) => !isPosixLocale(name))
    .map(toLanguageTag)
    .filter((tag) => tag !== "");
  return [...new Set(tags)];
}

/**
 * The first of `candidates` that the app has a translation for, or
 * `undefined`.
 *
 * Each candidate is tried as a whole (`tr-TR`) and then by its language
 * alone (`tr`), the same way Paraglide matches browser languages.
 *
 * @param candidates Language tags, most preferred first
 * @param toLocale Paraglide's `toLocale` from the generated runtime: it
 *   returns the app's locale for a tag, ignoring case, or `undefined`
 */
export function findLocale<Locale extends string>(
  candidates: readonly string[],
  toLocale: (tag: string) => Locale | undefined,
): Locale | undefined {
  for (const tag of candidates) {
    const match = toLocale(tag) ?? toLocale(tag.split("-")[0]!);
    if (match) return match;
  }
  return undefined;
}

/** `C` and `POSIX` mean "untranslated", with or without a codeset (`C.UTF-8`) */
function isPosixLocale(name: string): boolean {
  const base = name.split(".")[0];
  return base === "C" || base === "POSIX";
}

/**
 * Converts a POSIX locale name to a BCP 47 tag: `tr_TR.UTF-8` becomes
 * `tr-TR`. The codeset (`.UTF-8`) and modifier (`@euro`) are dropped.
 */
function toLanguageTag(name: string): string {
  return name.replace(/[.@].*$/, "").replaceAll("_", "-");
}
