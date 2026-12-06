/**
 * Update checks and self-updates for mudui apps. Optional: import it in
 * `main.ts` if you want it.
 *
 * ```ts
 * import { autoUpdate, githubReleases } from "mudui/update";
 * import pkg from "../package.json" with { type: "json" };
 *
 * const updates = autoUpdate({
 *   name: pkg.name,
 *   version: pkg.version,
 *   source: githubReleases({ repo: "me/my-app" }),
 * });
 *
 * const app = render(App);
 * await app.waitUntilExit();
 * await updates.report(); // "my-app was updated from 1.2.0 to 1.2.3. …"
 * ```
 *
 * - Checks at most once a day, in the background, so the app starts as fast as before.
 * - Updates executables built with `mudui build` in place. Apps run by Bun
 *   (installed from npm, or in development) are told how to update instead.
 * - Major updates (1.x to 2.0, or 0.3 to 0.4) are never installed on their
 *   own unless `allowMajor` is set. They are reported, so people can update
 *   when they choose, such as with {@link Updater.install}.
 * - Downloads must match a checksum, and you can add your own check, such as
 *   a signature, with `verify`.
 * - People can turn checks off with the `NO_UPDATE_NOTIFIER` environment
 *   variable. They are also off when `CI` is set.
 *
 * Releases come from a source: {@link githubReleases}, {@link npmRegistry},
 * {@link jsonManifest}, or your own object with a `releases()` method.
 *
 * @module mudui/update
 */
// Re-exports come first: the module comment above stays with them in the
// generated .d.ts, which leaves out imports that are only used at run time
export {
  githubReleases,
  jsonManifest,
  npmRegistry,
  type ChecksumValue,
  type GithubReleasesOptions,
  type JsonManifestOptions,
  type ManifestRelease,
  type NpmRegistryOptions,
  type Release,
  type SourceContext,
  type UpdateSource,
} from "./sources.js";
export {
  isMajorUpdate,
  isNewer,
  isPrerelease,
  versionFromTag,
} from "./versions.js";
export { replaceExecutable } from "./install.js";
export type { Checksum, ChecksumAlgorithm } from "../internal/files.js";

import { mkdir } from "fs/promises";
import { basename, dirname, join } from "path";
import {
  executableFileName,
  hostTarget,
  targetName,
} from "../build/targets.js";
import {
  archiveFormat,
  cacheDirectory,
  download,
  extractFile,
  verifyChecksum,
} from "../internal/files.js";
import { removeOldExecutables, replaceExecutable } from "./install.js";
import type { Release, SourceContext, UpdateSource } from "./sources.js";
import { isMajorUpdate, isNewer, isPrerelease } from "./versions.js";

const DAY = 24 * 60 * 60 * 1000;

export interface UpdaterOptions {
  /** The app's name, used in messages, file names and the cache */
  name: string;
  /** The version that is running, usually `version` from `package.json` */
  version: string;
  /** Where releases come from */
  source: UpdateSource;
  /**
   * Install major updates (1.x to 2.0, or 0.3 to 0.4) too. Default `false`:
   * major updates are only reported.
   */
  allowMajor?: boolean;
  /** Offer pre-releases such as `2.0.0-beta.1`. Default `false`. */
  prerelease?: boolean;
  /** How long a check's result is reused, in milliseconds. Default one day; `0` checks every time. */
  checkInterval?: number;
  /**
   * Refuse downloads that have no checksum to check against. Default `true`.
   * Only turn it off when `verify` checks the file in another way.
   */
  requireChecksum?: boolean;
  /**
   * Your own check of a download, after the checksum, such as verifying a
   * signature. Return `false` or throw to reject the file.
   */
  verify?: (
    file: Uint8Array,
    release: Release,
  ) => boolean | void | Promise<boolean | void>;
  /** The executable to replace. Default: the running one. */
  executablePath?: string;
  /** Where the last check's result is kept. Default: the app's cache directory. */
  cacheDir?: string;
}

/** The result of {@link Updater.check} */
export interface UpdateCheck {
  /** The version that is running */
  current: string;
  /** The newest version there is, or `null` if the source lists none */
  latest: string | null;
  /** The newest version to update to, or `null` when the app is up to date */
  update: Release | null;
  /** A newer major version that isn't installed on its own (see `allowMajor`) */
  major: Release | null;
  /** When the source was asked */
  checkedAt: Date;
  /** The result was reused from an earlier check */
  cached: boolean;
}

export interface InstallOptions {
  /** Install even a major update. Default: the updater's `allowMajor`. */
  allowMajor?: boolean;
  /** Called as the download arrives. `total` is `undefined` when the server doesn't say. */
  onProgress?: (received: number, total: number | undefined) => void;
}

export interface Updater {
  readonly options: Readonly<UpdaterOptions>;
  /**
   * Whether this copy of the app can replace itself: it's an executable built
   * with `mudui build`, not a script run by Bun.
   */
  readonly canInstall: boolean;
  /** Asks the source for newer versions, or reuses a recent answer unless `force` is set */
  check(options?: { force?: boolean }): Promise<UpdateCheck>;
  /**
   * Downloads, checks and installs a release: the given one, the given
   * version, or the newest allowed one. Returns the installed release, or
   * `null` when the app is up to date. The new version runs from the next start.
   */
  install(
    release?: Release | string,
    options?: InstallOptions,
  ): Promise<Release | null>;
  /** The command or steps that update the app by hand, for messages */
  howToUpdate(release?: Release): string;
}

interface SavedCheck {
  checkedAt: number;
  current: string;
  latest: string | null;
  update: string | null;
  major: string | null;
}

/** Creates an {@link Updater}. Nothing happens until you call its methods. */
export function createUpdater(options: UpdaterOptions): Updater {
  const executablePath = options.executablePath ?? process.execPath;
  const canInstall =
    options.executablePath !== undefined || Bun.isStandaloneExecutable;
  const cacheFile = join(
    options.cacheDir ?? cacheDirectory(options.name),
    "update-check.json",
  );
  const context = sourceContext(options);

  if (canInstall) void removeOldExecutables(executablePath);

  async function releases(): Promise<Release[]> {
    const all = await options.source.releases(context);
    return all.filter(
      (release) =>
        options.prerelease ||
        !(release.prerelease ?? isPrerelease(release.version)),
    );
  }

  /** The newest release, and the newest one allowed without a major update */
  function pick(all: Release[], allowMajor: boolean) {
    const newer = all
      .filter((release) => isNewer(release.version, options.version))
      .sort((a, b) => Bun.semver.order(b.version, a.version));
    const newest = newer[0] ?? null;
    const allowed =
      newer.find(
        (release) =>
          allowMajor || !isMajorUpdate(options.version, release.version),
      ) ?? null;
    return {
      latest: newest?.version ?? latestVersion(all),
      update: allowed,
      major: newest && newest !== allowed ? newest : null,
    };
  }

  async function check({ force = false } = {}): Promise<UpdateCheck> {
    const interval = options.checkInterval ?? DAY;
    if (!force && interval > 0) {
      const saved = await readSavedCheck(cacheFile);
      if (
        saved &&
        saved.current === options.version &&
        Date.now() - saved.checkedAt < interval
      ) {
        return {
          current: options.version,
          latest: saved.latest,
          update: saved.update ? { version: saved.update } : null,
          major: saved.major ? { version: saved.major } : null,
          checkedAt: new Date(saved.checkedAt),
          cached: true,
        };
      }
    }

    const found = pick(await releases(), options.allowMajor ?? false);
    const result: UpdateCheck = {
      current: options.version,
      ...found,
      checkedAt: new Date(),
      cached: false,
    };
    await saveCheck(cacheFile, {
      checkedAt: result.checkedAt.getTime(),
      current: options.version,
      latest: result.latest,
      update: result.update?.version ?? null,
      major: result.major?.version ?? null,
    });
    return result;
  }

  async function install(
    wanted?: Release | string,
    installOptions: InstallOptions = {},
  ): Promise<Release | null> {
    if (!canInstall) {
      throw new Error(
        `${options.name} is run by Bun here, not as an executable, so it can't update itself. ${howToUpdate()}`,
      );
    }

    let release: Release | null;
    if (typeof wanted === "object" && wanted.download) {
      release = wanted;
    } else {
      // a release without a download (such as one from a cached check) is looked up again
      const version = typeof wanted === "string" ? wanted : wanted?.version;
      const all = await releases();
      release = version
        ? (all.find((release) => release.version === version) ?? null)
        : pick(all, installOptions.allowMajor ?? options.allowMajor ?? false)
            .update;
      if (version && !release) {
        throw new Error(`${options.name} ${version} isn't among the releases.`);
      }
    }
    if (!release) return null;

    const allowMajor = installOptions.allowMajor ?? options.allowMajor ?? false;
    if (!allowMajor && isMajorUpdate(options.version, release.version)) {
      throw new Error(
        `${options.name} ${release.version} is a major update, which isn't installed without allowMajor.`,
      );
    }
    if (!release.download) {
      throw new Error(
        `${options.name} ${release.version} has no download for this machine (${context.target}). ${howToUpdate(release)}`,
      );
    }

    const fileName = release.fileName ?? context.executableName;
    const bytes =
      typeof release.download === "function"
        ? await release.download()
        : await download(release.download, {
            onProgress: installOptions.onProgress,
          });

    const checksum =
      typeof release.checksum === "function"
        ? await release.checksum()
        : release.checksum;
    if (checksum) {
      verifyChecksum(bytes, checksum, fileName);
    } else if (options.requireChecksum ?? true) {
      throw new Error(
        `${options.name} ${release.version} has no checksum, so the download can't be checked and wasn't installed. ` +
          `Publish SHASUMS256.txt with the release (mudui build writes it), or set requireChecksum: false and check it with verify.`,
      );
    }
    if (options.verify && (await options.verify(bytes, release)) === false) {
      throw new Error(
        `${options.name} ${release.version} failed the update check (verify), so it wasn't installed.`,
      );
    }

    const format = archiveFormat(fileName);
    const executable = format
      ? await extractFile(bytes, format, archivePicker(release, context))
      : bytes;
    await replaceExecutable(executablePath, executable);

    // the next check shouldn't offer the version that was just installed
    await saveCheck(cacheFile, {
      checkedAt: Date.now(),
      current: release.version,
      latest: release.version,
      update: null,
      major: null,
    });
    return release;
  }

  function howToUpdate(release?: Release): string {
    if (!canInstall) {
      return `Update it with: bun i -g ${options.name}@${release?.version ?? "latest"}`;
    }
    return release?.url
      ? `Download it from ${release.url}`
      : `Download the new version from where you got ${options.name}.`;
  }

  return { options, canInstall, check, install, howToUpdate };
}

function sourceContext(options: UpdaterOptions): SourceContext {
  const host = hostTarget();
  return {
    name: options.name,
    currentVersion: options.version,
    target: targetName(host),
    executableName: executableFileName(options.name, host),
  };
}

/** Chooses the executable in an archive: the given path, the only file, or the one named like the app */
function archivePicker(
  release: Release,
  context: SourceContext,
): (path: string) => boolean {
  const wanted = release.pathInArchive;
  if (typeof wanted === "function") return wanted;
  if (typeof wanted === "string") return (path) => path === wanted;
  const names = new Set([
    context.executableName,
    context.name,
    `${context.name}.exe`,
  ]);
  return (path) => names.has(basename(path));
}

function latestVersion(releases: Release[]): string | null {
  const sorted = releases
    .map((release) => release.version)
    .sort((a, b) => Bun.semver.order(b, a));
  return sorted[0] ?? null;
}

async function readSavedCheck(file: string): Promise<SavedCheck | null> {
  try {
    return (await Bun.file(file).json()) as SavedCheck;
  } catch {
    return null; // not checked yet, or the file is damaged: check again
  }
}

async function saveCheck(file: string, check: SavedCheck): Promise<void> {
  try {
    await mkdir(dirname(file), { recursive: true });
    await Bun.write(file, JSON.stringify(check));
  } catch {
    // a read-only home directory only means checking more often
  }
}

/** What {@link autoUpdate} did */
export type AutoUpdateResult =
  | { status: "disabled" }
  | { status: "up-to-date"; check: UpdateCheck }
  | { status: "installed"; check: UpdateCheck; release: Release }
  /** A newer version that this copy can't install itself, or `install` is off */
  | { status: "available"; check: UpdateCheck; release: Release }
  /** A major update, which isn't installed without `allowMajor` */
  | { status: "major-available"; check: UpdateCheck; release: Release }
  /** The check or the install failed. `release` is set when the install did. */
  | { status: "failed"; error: Error; release?: Release };

export interface AutoUpdateOptions extends UpdaterOptions {
  /**
   * Install allowed updates in the background. Default `true`. With `false`,
   * updates are only reported.
   */
  install?: boolean;
  /**
   * Check at all. Default: `true`, unless the `NO_UPDATE_NOTIFIER` or `CI`
   * environment variable is set.
   */
  enabled?: boolean;
  /**
   * The command that updates the app, mentioned in messages about updates
   * that weren't installed, such as `my-app update`. Default: download or
   * `bun i -g` instructions.
   */
  updateCommand?: string;
}

export interface AutoUpdate {
  readonly updater: Updater;
  /** Settles when the check (and the install, if any) is done. Never rejects. */
  readonly result: Promise<AutoUpdateResult>;
  /**
   * Waits for the result, for at most `timeout` milliseconds (default 3000),
   * and prints a message about it, if there is one. Call it after the app
   * exits, so the message doesn't land in the middle of the interface.
   */
  report(options?: {
    timeout?: number;
    print?: (message: string) => void;
  }): Promise<AutoUpdateResult | undefined>;
  /** The message for a result, or `null` when there is nothing to say */
  message(result: AutoUpdateResult): string | null;
}

/**
 * Checks for updates in the background as the app starts, installs allowed
 * ones, and reports what happened when you call `report()`. See the module
 * description for an example.
 */
export function autoUpdate(options: AutoUpdateOptions): AutoUpdate {
  const updater = createUpdater(options);
  const env = process.env;
  const enabled = options.enabled ?? !(env.NO_UPDATE_NOTIFIER || env.CI);

  async function run(): Promise<AutoUpdateResult> {
    if (!enabled) return { status: "disabled" };
    let check: UpdateCheck;
    try {
      check = await updater.check();
    } catch (error) {
      return { status: "failed", error: error as Error };
    }

    if (check.update) {
      if (options.install === false || !updater.canInstall) {
        return { status: "available", check, release: check.update };
      }
      try {
        const release = await updater.install(check.update);
        if (release) return { status: "installed", check, release };
      } catch (error) {
        return {
          status: "failed",
          error: error as Error,
          release: check.update,
        };
      }
    }
    if (check.major) {
      return { status: "major-available", check, release: check.major };
    }
    return { status: "up-to-date", check };
  }

  const result = run();

  function message(result: AutoUpdateResult): string | null {
    const name = options.name;
    const how = (release: Release) =>
      options.updateCommand
        ? `Update with: ${options.updateCommand}`
        : updater.howToUpdate(release);
    switch (result.status) {
      case "installed":
        return `${name} was updated from ${options.version} to ${result.release.version}. The new version runs next time.`;
      case "available":
        return `${name} ${result.release.version} is available (you have ${options.version}). ${how(result.release)}`;
      case "major-available":
        return (
          `${name} ${result.release.version} is available (you have ${options.version}). ` +
          `It's a major update that may change how things work, so it wasn't installed automatically. ${how(result.release)}`
        );
      case "failed":
        // a failed check (such as being offline) isn't worth interrupting for, a failed install is
        return result.release
          ? `${name} couldn't update to ${result.release.version}: ${result.error.message}`
          : null;
      default:
        return null; // up to date, or checks are off
    }
  }

  async function report({
    timeout = 3000,
    print = (text: string) => console.error(text),
  } = {}) {
    // a cleared timer, not Bun.sleep: a pending sleep would keep the process alive
    let timedOut!: () => void;
    const timeoutReached = new Promise<undefined>((resolve) => {
      timedOut = () => resolve(undefined);
    });
    const timer = setTimeout(timedOut, timeout);
    const done = await Promise.race([result, timeoutReached]);
    clearTimeout(timer);
    const text = done && message(done);
    if (text) print(text);
    return done;
  }

  return { updater, result, report, message };
}
