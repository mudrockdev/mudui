#!/usr/bin/env bun
/**
 * The `mudui` command. For now it has one subcommand, `build`:
 *
 * ```sh
 * mudui build                        # an executable for this machine
 * mudui build linux darwin windows   # executables for other platforms
 * mudui build npm                    # dist/<name>.js, for publishing to npm
 * mudui build --aot --bun canary     # compiled ahead of time, with Bun canary
 * ```
 *
 * @module
 */
import { BuildError, build } from "../build/index.js";
import { bunVersionHelp } from "../build/bun.js";
import { command, createColors } from "../cli/index.js";

/** Colours for error messages, which go to standard error */
const errorColors = createColors({ stream: process.stderr });

/** mudui's own version, from the package.json above this file (in `src/` and in `dist/`) */
async function muduiVersion(): Promise<string> {
  let directory = import.meta.dir;
  for (let i = 0; i < 4; i++) {
    const file = Bun.file(`${directory}/package.json`);
    if (await file.exists()) {
      const manifest = (await file.json()) as {
        name?: string;
        version?: string;
      };
      if (manifest.name === "mudui" && manifest.version)
        return manifest.version;
    }
    directory = `${directory}/..`;
  }
  return "unknown";
}

const program = command("mudui")
  .description("Tools for mudui apps")
  .version(await muduiVersion())
  .configureOutput({ colors: "auto" });

program
  .command("build", "build the app into executables or an npm package")
  .argument(
    "[targets...]",
    "current (default), npm, or a platform such as linux, linux-arm64, darwin, darwin-x64, windows, linux-x64-musl",
  )
  .option("-e, --entry <file>", "the app's entry point", {
    default: "./src/main.ts",
  })
  .option("-o, --outdir <dir>", "where the builds go", { default: "dist" })
  .option(
    "-n, --name <name>",
    "the app's name in file names (default: from package.json)",
  )
  .option(
    "--aot",
    "compile ahead of time; only for this machine, and needs Bun canary (experimental)",
  )
  .option(
    "--trim",
    "leave the parts of Bun the app doesn't use out of executables",
  )
  .option("--bun <version>", `the Bun to build with: ${bunVersionHelp}`, {
    env: "MUDUI_BUN",
  })
  .option("--no-minify", "keep the code readable")
  .option("--sourcemap <kind>", "write source maps", {
    choices: ["none", "linked", "external", "inline"],
  })
  .option("--no-checksums", "don't write SHASUMS256.txt")
  .addHelpText(
    "after",
    [
      "Examples:",
      "  mudui build                      an executable for this machine",
      "  mudui build linux windows npm    several targets",
      "  mudui build --aot --bun canary   ahead of time, with the newest Bun canary",
      "  mudui build --bun '#12345'       with the Bun build of pull request #12345",
      "",
      "For more control, call build() from mudui/build in a script instead.",
    ].join("\n"),
  )
  .action(async (targets, options) => {
    try {
      await build({
        targets: targets.length > 0 ? targets : ["current"],
        entry: options.entry,
        outdir: options.outdir,
        name: options.name,
        aot: options.aot,
        trim: options.trim,
        bun: options.bun,
        minify: options.minify,
        sourcemap: options.sourcemap,
        checksums: options.checksums,
      });
    } catch (error) {
      // a build error already includes Bun's messages; anything else is a plain message
      console.error(
        `${errorColors.bold.red("error:")} ${(error as Error).message}`,
      );
      if (!(error instanceof BuildError) && process.env.DEBUG)
        console.error(error);
      process.exit(1);
    }
  });

await program.parseAsync();
