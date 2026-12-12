/**
 * Syntax highlighting for code samples, done with Shiki while the site is
 * prerendered. Pages get finished HTML, so no highlighter code is sent to the
 * browser.
 *
 * The colours come from the `--shiki-*` CSS variables in
 * `src/routes/layout.css`, which use the same palette as the terminal pictures.
 */
import {
  createCssVariablesTheme,
  createHighlighter,
  type BundledLanguage,
} from "shiki";

const theme = createCssVariablesTheme({
  name: "mudrock",
  variablePrefix: "--shiki-",
});

// Created once and shared by every page that highlights code
const highlighter = createHighlighter({
  themes: [theme],
  langs: ["svelte", "typescript", "shellscript", "toml"],
});

export type Language = Extract<
  BundledLanguage,
  "svelte" | "typescript" | "shellscript" | "toml"
>;

/** Returns the code as highlighted HTML: a `<pre class="shiki">` element */
export async function highlight(code: string, lang: Language): Promise<string> {
  return (await highlighter).codeToHtml(code.trim(), {
    lang,
    theme: "mudrock",
  });
}
