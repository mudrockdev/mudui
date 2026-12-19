/**
 * Whitespace handling for components compiled for the terminal. It uses no
 * Bun APIs, so other build tools (such as the website's Vite config) can use it.
 */
import { parse, type AST } from "svelte/compiler";

/**
 * Gives template whitespace HTML semantics: a run of whitespace that contains a
 * line break becomes a single space. Formatters such as Prettier assume these
 * semantics and freely turn spaces into line breaks plus indentation, but in a
 * terminal a line break in text is a real line break. Only static text in the
 * template is affected: attribute values, `{expressions}` and scripts are left alone.
 */
export function normalizeWhitespace(source: string, filename?: string): string {
  if (!source.includes("\n")) return source;
  const ast = parse(source, { modern: true, filename });
  const ranges: Array<{ start: number; end: number; text: string }> = [];

  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) visit(child);
      return;
    }
    const n = node as Record<string, unknown>;
    if (n.type === "Fragment") {
      for (const child of (n as unknown as AST.Fragment).nodes) {
        if (child.type === "Text") {
          const text = child.raw.replace(/[ \t]*\r?\n\s*/g, " ");
          if (text !== child.raw)
            ranges.push({ start: child.start, end: child.end, text });
        } else {
          visit(child);
        }
      }
      return;
    }
    for (const key in n) {
      // attribute values are Text nodes too, but they're not content
      if (key === "attributes" || key === "metadata" || key === "expression")
        continue;
      visit(n[key]);
    }
  };
  visit(ast.fragment);

  let out = source;
  for (const range of ranges.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, range.start) + range.text + out.slice(range.end);
  }
  return out;
}
