/**
 * Lets Bun run the site's demos, as Vite does for the site (see vite.config.ts).
 *
 * Bun's runtime plugins can't change how bare imports such as "svelte" and
 * "mudui" resolve, and imports always resolve from the file's own directory.
 * So the demos are compiled here, and their "svelte" and "mudui" imports are
 * rewritten to files in the library's directory. That way the demos and the
 * library's components share one copy of svelte, as on the site, and "mudui"
 * is the library's source.
 */
import { plugin } from "bun";
import { compile } from "svelte/compiler";
import {
  mudui,
  normalizeWhitespace,
  rendererPath,
} from "../../src/lib/bun/plugin.ts";

const library = Bun.fileURLToPath(new URL("../../src/lib/", import.meta.url));

/** Where an import in a demo goes */
function resolveDemoImport(specifier: string): string {
  if (specifier === "mudui") return `${library}index.ts`;
  return Bun.resolveSync(specifier, library);
}

// Registered before mudui(), so it gets the demos: Bun uses the first matching plugin
plugin({
  name: "mudui-site-demos",
  setup(build) {
    build.onLoad(
      { filter: /[\\/]src[\\/]lib[\\/]demos[\\/][^\\/]+\.svelte$/ },
      async ({ path }) => {
        const source = normalizeWhitespace(await Bun.file(path).text(), path);
        const { js } = compile(source, {
          filename: path,
          generate: "client",
          css: "external",
          experimental: { customRenderer: () => rendererPath },
        });
        const contents = js.code.replaceAll(
          /\b(from|import)\s*(["'])((?:svelte|mudui)(?:\/[^"']*)?)\2/g,
          (_, keyword: string, _quote: string, specifier: string) =>
            `${keyword} ${JSON.stringify(resolveDemoImport(specifier))}`,
        );
        return { contents, loader: "js" };
      },
    );
  },
});

// the library's own components
plugin(mudui());
