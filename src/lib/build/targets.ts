/**
 * Build targets: which platform an executable is for, or the npm package's
 * JavaScript file.
 */

/** An operating system that Bun builds executables for */
export type Platform = "linux" | "darwin" | "windows";

/** A processor architecture that Bun builds executables for */
export type Arch = "x64" | "arm64";

/** A single executable for one platform */
export interface ExecutableTarget {
  kind: "executable";
  platform: Platform;
  arch: Arch;
  /** Linux only: link against musl instead of glibc, for Alpine and similar */
  musl?: boolean;
  /** x64 only: run on processors without AVX2, made before about 2013 */
  baseline?: boolean;
  /** This is the machine doing the build, so Bun uses itself as the runtime */
  host?: boolean;
}

/** One JavaScript file that runs on Bun, for publishing to npm */
export interface NpmTarget {
  kind: "npm";
}

export type BuildTarget = ExecutableTarget | NpmTarget;

/** The architecture each platform gets when a target names none */
export const defaultArch: Record<Platform, Arch> = {
  linux: "x64",
  windows: "x64",
  darwin: "arm64",
};

const platforms = Object.keys(defaultArch) as Platform[];

/** Words that mean a platform, as used by Node and by people */
const platformAliases: Record<string, Platform> = {
  linux: "linux",
  darwin: "darwin",
  macos: "darwin",
  mac: "darwin",
  windows: "windows",
  win32: "windows",
  win: "windows",
};

const archAliases: Record<string, Arch> = {
  x64: "x64",
  amd64: "x64",
  arm64: "arm64",
  aarch64: "arm64",
};

/** The machine this code runs on, as a build target */
export function hostTarget(): ExecutableTarget {
  const platform = platformAliases[process.platform];
  const arch = archAliases[process.arch];
  if (!platform || !arch) {
    throw new Error(
      `Bun doesn't build executables for this machine (${process.platform} ${process.arch}). ` +
        `Name a target instead, such as linux-x64.`,
    );
  }
  return { kind: "executable", platform, arch, host: true };
}

/**
 * Reads a target name:
 *
 * - `current` (or `host`): this machine
 * - `npm`: one JavaScript file that runs on Bun, for publishing to npm
 * - a platform, `linux`, `darwin` (or `macos`) or `windows`, optionally with an
 *   architecture and variants: `linux-arm64`, `darwin-x64`, `linux-x64-musl`,
 *   `windows-x64-baseline`. Without an architecture, Linux and Windows get x64
 *   and macOS gets arm64 (Apple Silicon).
 */
export function parseTarget(name: string): BuildTarget {
  const words = name.trim().toLowerCase().split("-");
  const [first, ...rest] = words;
  if (first === "npm" && rest.length === 0) return { kind: "npm" };
  if ((first === "current" || first === "host") && rest.length === 0) {
    return hostTarget();
  }

  const platform = platformAliases[first ?? ""];
  if (!platform) throw unknownTarget(name);

  const target: ExecutableTarget = {
    kind: "executable",
    platform,
    arch: defaultArch[platform],
  };
  for (const word of rest) {
    if (word in archAliases) target.arch = archAliases[word]!;
    else if (word === "musl" && platform === "linux") target.musl = true;
    else if (word === "baseline") target.baseline = true;
    else throw unknownTarget(name);
  }
  if (target.baseline && target.arch !== "x64") {
    throw new Error(`"${name}": baseline builds are only for x64 processors.`);
  }

  const host = hostTarget();
  if (
    host.platform === target.platform &&
    host.arch === target.arch &&
    !target.musl &&
    !target.baseline
  ) {
    target.host = true;
  }
  return target;
}

function unknownTarget(name: string): Error {
  return new Error(
    `"${name}" is not a build target. Use current, npm, or a platform (${platforms.join(", ")}) ` +
      `with an optional architecture and variant, such as linux-arm64 or linux-x64-musl.`,
  );
}

/** A short name for a target, used in file names and messages: `linux-x64-musl`, `npm` */
export function targetName(target: BuildTarget): string {
  if (target.kind === "npm") return "npm";
  let name = `${target.platform}-${target.arch}`;
  if (target.musl) name += "-musl";
  if (target.baseline) name += "-baseline";
  return name;
}

/** The value of Bun's `compile.target` option for an executable target */
export function bunCompileTarget(
  target: ExecutableTarget,
): Bun.Build.CompileTarget {
  let name = `bun-${target.platform}-${target.arch}`;
  if (target.baseline) name += "-baseline";
  if (target.musl) name += "-musl";
  return name as Bun.Build.CompileTarget;
}

/**
 * The file name of an executable: `<name>-<target>`, with `.exe` on Windows.
 * The update helper in `mudui/update` looks for these names in releases.
 */
export function executableFileName(
  name: string,
  target: ExecutableTarget,
): string {
  const extension = target.platform === "windows" ? ".exe" : "";
  return `${name}-${targetName(target)}${extension}`;
}
