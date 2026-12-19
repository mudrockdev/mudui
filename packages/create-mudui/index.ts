#!/usr/bin/env bun
/**
 * create-mudui: scaffolds a terminal app with Svelte and mudui.
 *
 *   bun create mudui my-app
 */
import pkg from "./package.json" with { type: "json" };

const HELP = `
Usage: bun create mudui [dir] [options]

Options:
  --i18n           Add translations with Paraglide JS (asked when not given)
  --no-i18n        Don't add translations
  --no-install     Skip installing dependencies
  --mudui <spec>   mudui version or specifier to depend on (default: ^${pkg.version})
  -h, --help       Show this help
`;

const bold = (s: string) => `\x1b[1m${s}\x1b[22m`;
const cyan = (s: string) => `\x1b[36m${s}\x1b[39m`;
const red = (s: string) => `\x1b[31m${s}\x1b[39m`;

function fail(message: string): never {
  console.error(red(`error: ${message}`));
  process.exit(1);
}

/** `path` made absolute against the current directory (works with `/` and `\` separators) */
export function absolute(path: string): string {
  const url = /^([a-zA-Z]:)?[\\/]/.test(path)
    ? Bun.pathToFileURL(path)
    : new URL(
        path.split(/[\\/]/).map(encodeURIComponent).join("/"),
        Bun.pathToFileURL(`${process.cwd()}/`),
      );
  return Bun.fileURLToPath(url).replace(/(.)[\\/]+$/, "$1");
}

const basename = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? "";

/** A valid npm package name derived from the directory name */
export function packageName(dir: string): string {
  const name = basename(absolute(dir))
    .toLowerCase()
    .replace(/[^a-z0-9._~-]+/g, "-")
    .replace(/^[._-]+|-+$/g, "");
  return name || "mudui-app";
}

function isEmpty(dir: string): boolean {
  try {
    for (const _ of new Bun.Glob("*").scanSync({
      cwd: dir,
      dot: true,
      onlyFiles: false,
    }))
      return false;
  } catch {
    // doesn't exist yet
  }
  return true;
}

/** Packing drops these files, so the template stores them under other names */
const RENAMES: Record<string, string> = {
  _gitignore: ".gitignore",
  "_bunfig.toml": "bunfig.toml",
};

/**
 * Files where `{{name}}` is replaced with the package name, and where only
 * the matching `<!-- i18n -->` or `<!-- no-i18n -->` blocks are kept
 */
const TEMPLATED = new Set(["README.md", "AGENTS.md"]);

/**
 * Keeps the `<!-- i18n -->…<!-- /i18n -->` blocks of a template file when
 * `i18n` is true, or the `<!-- no-i18n -->…<!-- /no-i18n -->` blocks when it
 * is false, and removes the others. A block can be whole lines or part of a
 * line.
 */
export function chooseBlocks(text: string, i18n: boolean): string {
  const keep = i18n ? "i18n" : "no-i18n";
  const drop = i18n ? "no-i18n" : "i18n";
  return (
    text
      // a dropped block that starts a line takes its line break with it
      .replace(
        new RegExp(`<!-- ${drop} -->[\\s\\S]*?<!-- /${drop} -->(\\n?)`, "g"),
        (_block, lineBreak: string, offset: number) =>
          offset === 0 || text[offset - 1] === "\n" ? "" : lineBreak,
      )
      // markers of kept blocks: on their own line, or inside a line
      .replace(new RegExp(`^<!-- /?${keep} -->\\n`, "gm"), "")
      .replace(new RegExp(`<!-- /?${keep} -->`, "g"), "")
  );
}

/** The versions of the packages that translations need, kept in package.json's `config` */
const I18N_PACKAGES = {
  "@inlang/paraglide-js": pkg.config["@inlang/paraglide-js"],
  "@inlang/plugin-message-format": pkg.config["@inlang/plugin-message-format"],
};

export interface Options {
  dir: string;
  mudui?: string;
  /** Add translations with Paraglide JS. Default `false`. */
  i18n?: boolean;
}

/** Copies a template folder into `target`, filling in the templated files */
async function copyTemplate(
  template: string,
  target: string,
  name: string,
  i18n: boolean,
) {
  for (const file of new Bun.Glob("**/*").scanSync({
    cwd: template,
    dot: true,
  })) {
    const path = file.replaceAll("\\", "/");
    const source = Bun.file(`${template}/${path}`);
    const out = `${target}/${RENAMES[path] ?? path}`;
    if (TEMPLATED.has(path)) {
      const text = (await source.text()).replaceAll("{{name}}", name);
      await Bun.write(out, chooseBlocks(text, i18n));
    } else {
      await Bun.write(out, source);
    }
  }
}

/** Writes the project files into `dir`, which must be empty or not exist */
export async function create({
  dir,
  mudui = `^${pkg.version}`,
  i18n = false,
}: Options): Promise<string> {
  const target = absolute(dir);
  if (!isEmpty(target)) throw new Error(`${dir} is not empty`);

  const name = packageName(target);
  await copyTemplate(`${import.meta.dir}/template`, target, name, i18n);
  // the translated versions of some files, and the messages
  if (i18n)
    await copyTemplate(`${import.meta.dir}/template-i18n`, target, name, i18n);

  // with translations, compile the messages before anything that uses them
  const compiled = (script: string) =>
    i18n ? `bun run i18n && ${script}` : script;

  const manifest = {
    name,
    version: "0.0.0",
    type: "module",
    // `bun run build:npm` bundles the app into this one file, for `bun publish`
    bin: { [name]: `dist/${name}.js` },
    files: [`dist/${name}.js`],
    engines: { bun: pkg.config.bun },
    scripts: {
      ...(i18n && {
        // compiles messages/ into src/paraglide/
        i18n: "bunx --bun paraglide-js compile --silent",
      }),
      dev: compiled("bun --watch src/main.ts"),
      start: compiled("bun src/main.ts"),
      test: compiled("bun test"),
      "test:aot": compiled("bun test --aot --aot-allow-code-from-disk"),
      check: "bun check",
      lint: "bun lint",
      format: "bun fmt",
      // `mudui build` takes targets and options; see `mudui build --help`
      build: compiled("mudui build"),
      "build:linux": compiled("mudui build linux"),
      "build:windows": compiled("mudui build windows"),
      "build:darwin": compiled("mudui build darwin"),
      "build:npm": compiled("mudui build npm"),
      "build:aot": compiled("mudui build --aot --trim"),
      prepublishOnly: "bun run test && bun run build:npm",
    },
    // everything is bundled into the builds, so nothing is needed at runtime
    devDependencies: {
      "@types/bun": "latest",
      ...(i18n && I18N_PACKAGES),
      mudui,
      svelte: pkg.config.svelte,
    },
  };
  await Bun.write(
    `${target}/package.json`,
    JSON.stringify(manifest, null, 2) + "\n",
  );

  return name;
}

function parseArgs(argv: string[]) {
  const args = {
    help: false,
    install: true,
    i18n: undefined as boolean | undefined,
    mudui: undefined as string | undefined,
    dir: undefined as string | undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") args.help = true;
    else if (arg === "--no-install") args.install = false;
    else if (arg === "--i18n") args.i18n = true;
    else if (arg === "--no-i18n") args.i18n = false;
    else if (arg === "--mudui")
      args.mudui = argv[++i] ?? fail("--mudui needs a value");
    else if (arg.startsWith("--mudui="))
      args.mudui = arg.slice("--mudui=".length);
    else if (arg.startsWith("-")) fail(`unknown option ${arg}\n${HELP}`);
    else if (args.dir === undefined) args.dir = arg;
    else fail(`unexpected argument ${arg}`);
  }
  return args;
}

/** Runs a command in `dir`, showing its output, and stops with `error` if it fails */
async function run(command: string[], dir: string, error: string) {
  const proc = Bun.spawn(command, {
    cwd: absolute(dir),
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await proc.exited) !== 0) fail(error);
}

async function main() {
  const args = parseArgs(Bun.argv.slice(2));

  if (args.help) {
    console.log(HELP);
    return;
  }

  const dir =
    args.dir ??
    (prompt("Project directory:", "mudui-app")?.trim() || "mudui-app");

  // only ask when someone can answer; scripts and CI get no translations
  const i18n =
    args.i18n ??
    (process.stdin.isTTY &&
      confirm("Add translations (i18n) with Paraglide JS?"));

  try {
    await create({ dir, mudui: args.mudui, i18n });
  } catch (error) {
    fail((error as Error).message);
  }

  if (args.install) {
    console.log(`\nInstalling dependencies…`);
    await run(["bun", "install"], dir, "bun install failed");
    if (i18n) {
      // so the editor and type checks find src/paraglide/ right away
      console.log(`\nCompiling the messages…`);
      await run(
        ["bun", "run", "i18n"],
        dir,
        "compiling the messages failed. Run `bun run i18n` to try again",
      );
    }
  }

  console.log(`\n${bold("Done!")} Next steps:\n`);
  if (absolute(dir) !== absolute(".")) {
    console.log(
      `  ${cyan(`cd ${dir.includes(" ") ? JSON.stringify(dir) : dir}`)}`,
    );
  }
  if (!args.install) console.log(`  ${cyan("bun install")}`);
  console.log(`  ${cyan("bun run dev")}\n`);
}

if (import.meta.main) await main();
