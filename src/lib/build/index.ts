/**
 * Builds a mudui app into single executables, or into one JavaScript file for
 * npm. Use it from the command line or from a build script, like Bun:
 *
 * ```sh
 * mudui build                     # an executable for this machine
 * mudui build linux windows npm   # several targets
 * mudui build --aot               # compiled ahead of time
 * ```
 *
 * ```ts
 * // build.ts, run with `bun build.ts`
 * import { build } from "mudui/build";
 *
 * await build({ targets: ["linux", "darwin", "npm"], minify: true });
 * ```
 *
 * The executables are named `<name>-<target>` (`my-app-linux-x64`,
 * `my-app-windows-x64.exe`) and listed with their SHA-256 hashes in
 * `SHASUMS256.txt`, which is what `mudui/update` looks for in releases.
 *
 * @module mudui/build
 */
import type { BunPlugin } from "bun";
import { existsSync, readFileSync } from "fs";
import { mkdir } from "fs/promises";
import { basename, join, relative, resolve } from "path";
import { mudui } from "../bun/plugin.js";
import {
  formatChecksumList,
  hashBytes,
  parseChecksumList,
} from "../internal/files.js";
import { useBun, type InstallBunOptions } from "./bun.js";
import {
  bunCompileTarget,
  executableFileName,
  hostTarget,
  parseTarget,
  targetName,
  type BuildTarget,
  type ExecutableTarget,
} from "./targets.js";

export {
  bunRevision,
  bunVersionHelp,
  clearBunCache,
  describeBunVersion,
  installBun,
  parseBunVersion,
  useBun,
  type BunVersion,
  type InstallBunOptions,
} from "./bun.js";
export {
  bunCompileTarget,
  defaultArch,
  executableFileName,
  hostTarget,
  parseTarget,
  targetName,
  type Arch,
  type BuildTarget,
  type ExecutableTarget,
  type NpmTarget,
  type Platform,
} from "./targets.js";

/** Options of `Bun.build({ compile })` */
export interface CompileOptions extends Bun.CompileBuildOptions {
  /** Any other option that Bun knows */
  [option: string]: unknown;
}

export interface BuildOptions {
  /**
   * What to build: `current` (this machine), `npm`, or a platform with an
   * optional architecture, such as `linux`, `linux-arm64`, `darwin-x64` or
   * `windows`. See {@link parseTarget} for every form. Default `current`.
   */
  targets?: string | BuildTarget | Array<string | BuildTarget>;
  /** The app's entry point. Default `./src/main.ts`. */
  entry?: string;
  /** Where the builds go. Default `dist`. */
  outdir?: string;
  /** The project directory, which relative paths start from. Default: the current directory. */
  root?: string;
  /** The app's name, used in file names. Default: `name` in the project's `package.json`. */
  name?: string;
  /** Make the code smaller. Default `true`. */
  minify?: boolean;
  /** Write source maps (`linked`, `external`, `inline` or `none`). Default `none`. */
  sourcemap?: Bun.BuildConfig["sourcemap"];
  /**
   * Compile executables ahead of time: the code becomes machine code at build
   * time, so the app starts faster and the file is smaller. Experimental:
   *
   * - It needs Bun 1.5.0 or newer.
   * - It only builds for the machine it runs on. Build other platforms on those platforms.
   * - Type errors in the app's TypeScript stop the build.
   *
   * Default `false`. Has no effect on the `npm` target.
   */
  aot?: boolean;
  /**
   * Leave the parts of Bun the app never uses out of executables, which makes
   * them much smaller. The executable can then no longer act as `bun`
   * (`BUN_BE_BUN=1`). Needs Bun 1.5.0 or newer. Default `false`.
   */
  trim?: boolean;
  /**
   * The Bun that builds the app: `current` (default), `latest`, a release
   * such as `1.5.0`, or the path of a Bun executable. Other versions are
   * downloaded once and kept in a cache. See {@link parseBunVersion}.
   *
   * When it isn't the running Bun, the whole command runs again with that
   * Bun, so call `build()` before anything else in a build script.
   */
  bun?: string;
  /** Write `SHASUMS256.txt` with the hash of each executable. Default `true`. */
  checksums?: boolean;
  /** Plugins added after mudui's Svelte plugin */
  plugins?: BunPlugin[];
  /** Extra `compile` options for executables, such as `assets` or `windows` */
  compile?: Partial<CompileOptions>;
  /** Extra `Bun.build` options, such as `define` or `external`. They win over mudui's. */
  config?: Partial<Bun.BuildConfig>;
  /** Where progress messages go. Default `console.log`; `false` for none. */
  log?: false | ((message: string) => void);
  /** Where downloaded Bun builds are kept. Default: mudui's cache directory. */
  cacheDir?: string;
}

/** One file that {@link build} wrote */
export interface BuildOutput {
  target: BuildTarget;
  /** The file's path */
  path: string;
  /** Size in bytes */
  size: number;
  /** SHA-256 hash, for executables */
  sha256?: string;
}

/** Thrown when Bun can't build the app. `logs` has Bun's messages. */
export class BuildError extends Error {
  readonly logs: Bun.BuildOutput["logs"];

  constructor(message: string, logs: Bun.BuildOutput["logs"] = []) {
    super(message);
    this.name = "BuildError";
    this.logs = logs;
  }
}

/** The settings that every target shares, with defaults filled in */
export interface ResolvedBuildOptions {
  root: string;
  entry: string;
  outdir: string;
  name: string;
  minify: boolean;
  sourcemap: Bun.BuildConfig["sourcemap"];
  aot: boolean;
  trim: boolean;
  plugins: BunPlugin[];
  compile: Partial<CompileOptions>;
  config: Partial<Bun.BuildConfig>;
}

/** Fills in the defaults of {@link BuildOptions} */
export async function resolveBuildOptions(
  options: BuildOptions = {},
): Promise<ResolvedBuildOptions> {
  const root = resolve(options.root ?? process.cwd());
  return {
    root,
    entry: resolve(root, options.entry ?? "./src/main.ts"),
    outdir: resolve(root, options.outdir ?? "dist"),
    name: options.name ?? (await packageName(root)),
    minify: options.minify ?? true,
    sourcemap: options.sourcemap ?? "none",
    aot: options.aot ?? false,
    trim: options.trim ?? false,
    plugins: options.plugins ?? [],
    compile: options.compile ?? {},
    config: options.config ?? {},
  };
}

/** The `name` in `root/package.json`, or the directory's name */
async function packageName(root: string): Promise<string> {
  const manifest = join(root, "package.json");
  if (existsSync(manifest)) {
    const { name } = (await Bun.file(manifest).json()) as { name?: string };
    // a scoped name such as @me/app becomes app
    if (name) return name.replace(/^@[^/]+\//, "");
  }
  return basename(root);
}

/** Where a target's output goes */
export function outputPath(
  options: Pick<ResolvedBuildOptions, "outdir" | "name">,
  target: BuildTarget,
): string {
  return target.kind === "npm"
    ? join(options.outdir, `${options.name}.js`)
    : join(options.outdir, executableFileName(options.name, target));
}

/** Whether a file starts with a shebang line, such as `#!/usr/bin/env bun` */
function startsWithShebang(path: string): boolean {
  return existsSync(path) && readFileSync(path, "utf8").startsWith("#!");
}

/**
 * The `Bun.build` config that {@link build} uses for one target. Use it to
 * build with `Bun.build` yourself, changing anything you need:
 *
 * ```ts
 * const options = await resolveBuildOptions({ name: "my-app" });
 * const config = bunBuildConfig(options, parseTarget("linux"));
 * await Bun.build({ ...config, define: { DEBUG: "false" } });
 * ```
 */
export function bunBuildConfig(
  options: ResolvedBuildOptions,
  target: BuildTarget,
): Bun.BuildConfig {
  const shared = {
    entrypoints: [options.entry],
    root: options.root,
    // compile .svelte files for the terminal, with Svelte's client runtime
    plugins: [mudui(), ...options.plugins],
    conditions: ["svelte-custom-renderer"],
    minify: options.minify,
    sourcemap: options.sourcemap,
    throw: false,
  } satisfies Bun.BuildConfig;

  if (target.kind === "npm") {
    // everything (mudui, svelte) is bundled, so the package has no runtime dependencies
    return {
      ...shared,
      target: "bun",
      outdir: options.outdir,
      naming: `${options.name}.js`,
      // Bun keeps the entry point's own shebang, and a second one is a syntax error
      ...(startsWithShebang(options.entry)
        ? {}
        : { banner: "#!/usr/bin/env bun" }),
      ...options.config,
    } as Bun.BuildConfig;
  }

  const compile: CompileOptions = {
    // the executable runs on its own: don't pick up config files from wherever it's run
    autoloadBunfig: false,
    autoloadPackageJson: false,
    autoloadTsconfig: false,
    ...options.compile,
    outfile: outputPath(options, target),
  };
  // Without a target Bun uses itself, which is what the AOT compiler needs
  if (!target.host) compile.target = bunCompileTarget(target);
  if (options.aot) compile.aot = true;
  if (options.trim) compile.trim = true;

  return { ...shared, compile, ...options.config } as Bun.BuildConfig;
}

/** The first Bun release that compiles ahead of time */
const FIRST_AOT_BUN = "1.5.0";

/** Whether the running Bun can compile ahead of time: Bun 1.5.0 and newer can */
export function supportsAot(): boolean {
  return Bun.semver.satisfies(Bun.version, `>=${FIRST_AOT_BUN}`);
}

/**
 * Builds the app for each target and returns the files it wrote. Throws a
 * {@link BuildError} when a build fails.
 */
export async function build(
  options: BuildOptions = {},
): Promise<BuildOutput[]> {
  const log = options.log === false ? () => {} : (options.log ?? console.log);
  const installOptions: InstallBunOptions = { log, cacheDir: options.cacheDir };

  // may run the whole command again with another Bun, and not return
  if (options.bun) await useBun(options.bun, installOptions);

  const resolved = await resolveBuildOptions(options);
  const targets = [options.targets ?? "current"]
    .flat()
    .map((target) =>
      typeof target === "string" ? parseTarget(target) : target,
    );

  checkTargets(resolved, targets);
  if (!existsSync(resolved.entry)) {
    throw new BuildError(
      `The entry point ${resolved.entry} doesn't exist. Set it with --entry or the entry option.`,
    );
  }
  await mkdir(resolved.outdir, { recursive: true });

  const outputs: BuildOutput[] = [];
  for (const target of targets) {
    const path = outputPath(resolved, target);
    const kind = resolved.aot && target.kind === "executable" ? " (AOT)" : "";
    log(`Building ${targetName(target)}${kind}…`);

    const started = performance.now();
    const result = await Bun.build(bunBuildConfig(resolved, target));
    if (!result.success) {
      throw new BuildError(
        `Bun couldn't build ${targetName(target)}:\n${result.logs.map(String).join("\n")}`,
        result.logs,
      );
    }

    const bytes = await Bun.file(path).bytes();
    const output: BuildOutput = { target, path, size: bytes.length };
    if (target.kind === "executable")
      output.sha256 = hashBytes(bytes, "sha256");
    outputs.push(output);

    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    const megabytes = (bytes.length / 1_000_000).toFixed(1);
    log(`  ${relative(process.cwd(), path)} (${megabytes} MB, ${seconds}s)`);
  }

  if (options.checksums ?? true) await writeChecksums(resolved.outdir, outputs);
  return outputs;
}

/** Fails early, before anything is built, on combinations that can't work */
function checkTargets(
  options: ResolvedBuildOptions,
  targets: BuildTarget[],
): void {
  if (targets.length === 0) throw new BuildError("No targets to build.");
  if (!options.aot) return;

  const executables = targets.filter(
    (target): target is ExecutableTarget => target.kind === "executable",
  );
  const foreign = executables.filter((target) => !target.host);
  if (foreign.length > 0) {
    const host = targetName(hostTarget());
    throw new BuildError(
      `Ahead-of-time builds only work for the machine that builds them (${host}), ` +
        `so ${foreign.map(targetName).join(", ")} can't be built here. ` +
        `Build them on those machines (a CI matrix works well), or build them without --aot.`,
    );
  }
  if (executables.length > 0 && !supportsAot()) {
    throw new BuildError(
      `Bun ${Bun.version} can't compile ahead of time: that needs Bun ${FIRST_AOT_BUN} or newer. ` +
        `Run \`bun upgrade\`, or build with --bun latest (bun: "latest" in a script).`,
    );
  }
}

/**
 * Adds the executables' hashes to SHASUMS256.txt. Entries of other builds stay,
 * as long as their files are still there.
 */
async function writeChecksums(
  outdir: string,
  outputs: BuildOutput[],
): Promise<void> {
  const executables = outputs.filter((output) => output.sha256);
  if (executables.length === 0) return;

  const file = Bun.file(join(outdir, "SHASUMS256.txt"));
  const hashes = (await file.exists())
    ? parseChecksumList(await file.text())
    : new Map<string, string>();
  for (const name of hashes.keys()) {
    if (!existsSync(join(outdir, name))) hashes.delete(name);
  }
  for (const output of executables) {
    hashes.set(basename(output.path), output.sha256!);
  }
  await Bun.write(file, formatChecksumList(hashes));
}
