/**
 * Builds with a Bun other than the one that is running: the latest release,
 * a given release, or a Bun executable on disk.
 */
import { existsSync } from "fs";
import { chmod, mkdir, rename, rm } from "fs/promises";
import { join, resolve } from "path";
import {
  cacheDirectory,
  download,
  extractFile,
  parseChecksumList,
  verifyChecksum,
} from "../internal/files.js";

/** Which Bun to use, read from a version string by {@link parseBunVersion} */
export type BunVersion =
  | { kind: "current" }
  | { kind: "path"; path: string }
  | { kind: "release"; tag: string }
  | { kind: "latest" };

const GITHUB_REPOSITORY = "oven-sh/bun";

/** The accepted forms, for error messages and help text */
export const bunVersionHelp =
  "current, latest, a release such as 1.5.0, or the path of a Bun executable";

/**
 * Reads which Bun to build with:
 *
 * - `current`: the Bun that is running (the default)
 * - `latest`: the newest release
 * - a release: `1.5.0`, `v1.5.0` or `bun-v1.5.0`
 * - the path of a Bun executable, such as `./bun` or `C:\bun\bun.exe`
 */
export function parseBunVersion(spec: string): BunVersion {
  const value = spec.trim();
  const lower = value.toLowerCase();
  if (lower === "" || lower === "current") return { kind: "current" };
  if (lower === "latest" || lower === "stable") return { kind: "latest" };

  const release = /^(?:bun-)?v?(\d+\.\d+\.\d+(?:-[0-9a-z.]+)?)$/i.exec(value);
  if (release) return { kind: "release", tag: `bun-v${release[1]}` };

  if (/[\\/]/.test(value) || existsSync(value)) {
    return { kind: "path", path: resolve(value) };
  }

  throw new Error(`"${spec}" is not a Bun version. Use ${bunVersionHelp}.`);
}

/** A short description of a Bun version, for messages */
export function describeBunVersion(version: BunVersion): string {
  switch (version.kind) {
    case "current":
      return `Bun ${Bun.version}`;
    case "path":
      return `the Bun at ${version.path}`;
    case "release":
      return `Bun ${version.tag.replace(/^bun-v/, "")}`;
    case "latest":
      return "the latest Bun release";
  }
}

export interface InstallBunOptions {
  /** Where downloaded Bun builds are kept. Default: `bun` in mudui's cache directory. */
  cacheDir?: string;
  /** Prints progress. Default: nothing. */
  log?: (message: string) => void;
}

/**
 * Returns the path of a Bun executable for `version` that runs on this
 * machine, downloading it the first time. Downloads are checked against the
 * checksums that Bun publishes, and kept in a cache.
 *
 * Set `GITHUB_TOKEN` (or `GH_TOKEN`) if GitHub's limit of 60 requests an hour
 * without a token gets in the way, such as on shared CI machines.
 */
export async function installBun(
  version: BunVersion,
  options: InstallBunOptions = {},
): Promise<string> {
  const log = options.log ?? (() => {});
  const cacheDir = options.cacheDir ?? join(cacheDirectory("mudui"), "bun");

  if (version.kind === "current") return process.execPath;
  if (version.kind === "path") {
    if (!existsSync(version.path)) {
      throw new Error(`There is no Bun executable at ${version.path}.`);
    }
    return version.path;
  }

  const download = await findDownload(version);
  const directory = join(cacheDir, download.cacheKey);
  const executable = join(
    directory,
    process.platform === "win32" ? "bun.exe" : "bun",
  );
  if (existsSync(executable)) return executable;

  log(`Downloading ${download.description}…`);
  const bytes = await downloadWithProgress(download.url, log);
  verifyChecksum(bytes, download.checksum, download.fileName);
  const binary = await extractFile(bytes, (path) =>
    /(^|\/)bun(\.exe)?$/.test(path),
  );

  // Write next to the final path and rename, so a cancelled download never
  // leaves a half-written executable in the cache
  await mkdir(directory, { recursive: true });
  const partial = `${executable}.partial`;
  await Bun.write(partial, binary);
  await chmod(partial, 0o755);
  await rename(partial, executable);
  return executable;
}

/** Deletes every Bun build that {@link installBun} downloaded */
export async function clearBunCache(cacheDir?: string): Promise<void> {
  await rm(cacheDir ?? join(cacheDirectory("mudui"), "bun"), {
    recursive: true,
    force: true,
  });
}

/** The version and commit of a Bun executable, from `bun --revision` (`1.5.0+9749a871a`) */
export async function bunRevision(executable: string): Promise<string> {
  const child = Bun.spawn([executable, "--revision"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [output, code] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(
      `${executable} didn't run (exit code ${code}). It may be built for another kind of machine.`,
    );
  }
  return output.trim();
}

/** Where to download a Bun build for this machine, and how to check it */
interface BunDownload {
  url: string;
  fileName: string;
  /** A checksum, such as `"sha256:9f86…"` */
  checksum: string;
  /** The directory name in the cache; the same build always gets the same name */
  cacheKey: string;
  description: string;
}

/** Bun's name for this machine in its download file names: `linux-x64`, `darwin-aarch64` */
function hostArtifactName(): string {
  const platform =
    process.platform === "win32"
      ? "windows"
      : process.platform === "darwin"
        ? "darwin"
        : "linux";
  const arch = process.arch === "arm64" ? "aarch64" : "x64";
  // Alpine and other musl systems can't run the glibc build
  const musl = platform === "linux" && existsSync("/etc/alpine-release");
  return `${platform}-${arch}${musl ? "-musl" : ""}`;
}

async function findDownload(
  version: Exclude<BunVersion, { kind: "current" | "path" }>,
): Promise<BunDownload> {
  switch (version.kind) {
    case "release":
      return releaseDownload(version.tag);
    case "latest": {
      const release = await github<{ tag_name: string }>(
        `/repos/${GITHUB_REPOSITORY}/releases/latest`,
      );
      return releaseDownload(release.tag_name);
    }
  }
}

async function releaseDownload(tag: string): Promise<BunDownload> {
  const fileName = `bun-${hostArtifactName()}.zip`;
  const base = `https://github.com/${GITHUB_REPOSITORY}/releases/download/${tag}`;
  const sums = await fetchText(
    `${base}/SHASUMS256.txt`,
    `Bun ${tag.replace(/^bun-v/, "")} doesn't seem to exist. Releases are listed at https://github.com/${GITHUB_REPOSITORY}/releases.`,
  );
  const hash = parseChecksumList(sums).get(fileName);
  if (!hash) {
    throw new Error(`Bun ${tag} has no build for this machine (${fileName}).`);
  }
  return {
    url: `${base}/${fileName}`,
    fileName,
    checksum: `sha256:${hash}`,
    cacheKey: tag,
    description: `Bun ${tag.replace(/^bun-v/, "")}`,
  };
}

async function github<T>(path: string): Promise<T> {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: "application/vnd.github+json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (response.status === 403 || response.status === 429) {
    throw new Error(
      `GitHub refused the request (${response.status}), probably because of its rate limit. ` +
        `Wait an hour, or set GITHUB_TOKEN to a GitHub token to get a higher limit.`,
    );
  }
  if (response.status === 404) {
    throw new Error(`GitHub has nothing at ${path}.`);
  }
  if (!response.ok) {
    throw new Error(
      `GitHub answered ${response.status} ${response.statusText} for ${path}.`,
    );
  }
  return (await response.json()) as T;
}

async function fetchText(url: string, notFound: string): Promise<string> {
  const response = await fetch(url);
  if (response.status === 404) throw new Error(notFound);
  if (!response.ok) {
    throw new Error(
      `Couldn't download ${url}: the server answered ${response.status} ${response.statusText}.`,
    );
  }
  return await response.text();
}

async function downloadWithProgress(
  url: string,
  log: (message: string) => void,
): Promise<Uint8Array> {
  let lastReported = 0;
  return await download(url, {
    onProgress(received, total) {
      // Report every 10 MB, so the log isn't flooded
      if (received - lastReported < 10_000_000) return;
      lastReported = received;
      const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(0);
      log(
        total
          ? `  ${megabytes(received)} of ${megabytes(total)} MB`
          : `  ${megabytes(received)} MB`,
      );
    },
  });
}

/** Set on the build process that {@link useBun} starts, so it doesn't start another */
const RUNNING_UNDER = "MUDUI_BUILD_BUN";

/**
 * Makes sure the build runs with the Bun that `spec` names. When the running
 * Bun is a different one, this downloads the right one (see {@link installBun}),
 * runs the whole command again with it, and exits with its exit code: it
 * doesn't return. Anything the script did before this call happens twice, so
 * call it first.
 *
 * Does nothing for `current`, or when this process is already the restarted one.
 */
export async function useBun(
  spec: string,
  options: InstallBunOptions = {},
): Promise<void> {
  const version = parseBunVersion(spec);
  if (version.kind === "current") return;
  if (process.env[RUNNING_UNDER] === spec) return;

  const log = options.log ?? (() => {});
  const executable = await installBun(version, options);
  const revision = await bunRevision(executable);
  log(`Building with ${describeBunVersion(version)} (${revision})`);

  // process.argv[1] is the script (or the mudui command); execArgv keeps flags such as --conditions
  const child = Bun.spawn(
    [executable, ...process.execArgv, ...process.argv.slice(1)],
    {
      env: { ...process.env, [RUNNING_UNDER]: spec },
      stdio: ["inherit", "inherit", "inherit"],
    },
  );
  process.exit(await child.exited);
}
