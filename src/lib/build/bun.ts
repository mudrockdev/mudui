/**
 * Builds with a Bun other than the one that is running: a release, the
 * canary, or the build of a pull request or commit in Bun's repository.
 *
 * Pull requests and commits are found the way Bun's own `bun-pr` tool finds
 * them: the commit's status on GitHub links to its Buildkite build, and the
 * `build-bun` job of that build has the executables as zip files.
 */
import { existsSync } from "fs";
import { chmod, mkdir, readdir, rename, rm } from "fs/promises";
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
  | { kind: "latest" }
  | { kind: "canary" }
  | { kind: "pull-request"; number: number }
  | { kind: "commit"; sha: string };

const GITHUB_REPOSITORY = "oven-sh/bun";
const BUILDKITE_PIPELINE = "https://buildkite.com/bun/bun";

/** The accepted forms, for error messages and help text */
export const bunVersionHelp =
  "current, latest, canary, a release such as 1.4.5, a pull request such as #12345, " +
  "a commit such as 3f9a1c2, or the path of a Bun executable";

/**
 * Reads which Bun to build with:
 *
 * - `current`: the Bun that is running (the default)
 * - `latest`: the newest release
 * - `canary`: the newest canary build, made from every commit to Bun's main branch
 * - a release: `1.4.5`, `v1.4.5` or `bun-v1.4.5`
 * - a pull request: `#12345`, `pr:12345`, `12345` or its GitHub link
 * - a commit: `3f9a1c2` (7 to 40 hex digits), `commit:3f9a1c2` or its GitHub link.
 *   Use the `commit:` prefix for a short hash made only of digits.
 * - the path of a Bun executable, such as `./bun` or `C:\bun\bun.exe`
 */
export function parseBunVersion(spec: string): BunVersion {
  const value = spec.trim();
  const lower = value.toLowerCase();
  if (lower === "" || lower === "current") return { kind: "current" };
  if (lower === "latest" || lower === "stable") return { kind: "latest" };
  if (lower === "canary") return { kind: "canary" };

  const release = /^(?:bun-)?v?(\d+\.\d+\.\d+(?:-[0-9a-z.]+)?)$/i.exec(value);
  if (release) return { kind: "release", tag: `bun-v${release[1]}` };

  const link =
    /^https:\/\/github\.com\/oven-sh\/bun\/(pull|commit)\/([0-9a-f]+)/i.exec(
      value,
    );
  if (link) {
    return link[1] === "pull"
      ? { kind: "pull-request", number: Number(link[2]) }
      : { kind: "commit", sha: link[2]!.toLowerCase() };
  }

  const pullRequest = /^(?:#|pr:|pr-|pr\/)?(\d+)$/i.exec(value);
  if (pullRequest)
    return { kind: "pull-request", number: Number(pullRequest[1]) };

  const commit = /^(?:commit:)?([0-9a-f]{7,40})$/i.exec(value);
  if (commit) return { kind: "commit", sha: commit[1]!.toLowerCase() };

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
    case "canary":
      return "Bun canary";
    case "pull-request":
      return `Bun from pull request #${version.number}`;
    case "commit":
      return `Bun from commit ${version.sha.slice(0, 9)}`;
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
  const binary = await extractFile(bytes, "zip", (path) =>
    /(^|\/)bun(\.exe)?$/.test(path),
  );

  // Write next to the final path and rename, so a cancelled download never
  // leaves a half-written executable in the cache
  await mkdir(directory, { recursive: true });
  const partial = `${executable}.partial`;
  await Bun.write(partial, binary);
  await chmod(partial, 0o755);
  await rename(partial, executable);

  // Each canary replaces the one before, so older ones are only taking space
  if (version.kind === "canary") {
    await removeOtherCanaries(cacheDir, download.cacheKey);
  }
  return executable;
}

async function removeOtherCanaries(cacheDir: string, keep: string) {
  for (const entry of await readdir(cacheDir)) {
    if (entry.startsWith("canary-") && entry !== keep) {
      await rm(join(cacheDir, entry), { recursive: true, force: true });
    }
  }
}

/** Deletes every Bun build that {@link installBun} downloaded */
export async function clearBunCache(cacheDir?: string): Promise<void> {
  await rm(cacheDir ?? join(cacheDirectory("mudui"), "bun"), {
    recursive: true,
    force: true,
  });
}

/** The version and commit of a Bun executable, from `bun --revision` (`1.4.6-canary.1+b4928cbc2`) */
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
    case "canary":
      return canaryDownload();
    case "pull-request":
      return pullRequestDownload(version.number);
    case "commit": {
      const commit = await github<{ sha: string }>(
        `/repos/${GITHUB_REPOSITORY}/commits/${version.sha}`,
      );
      const found = await buildkiteDownload(commit.sha);
      if (!found) {
        throw new Error(
          `Commit ${version.sha} in Bun's repository has no ${hostArtifactName()} build. ` +
            `Bun's CI may still be building it, or its build failed. ` +
            `Builds are listed at https://github.com/${GITHUB_REPOSITORY}/commit/${commit.sha}.`,
        );
      }
      return found;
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

async function canaryDownload(): Promise<BunDownload> {
  // The canary release is replaced on every commit, so ask GitHub which upload
  // is current: a new upload means a new cache entry
  const release = await github<{
    assets: Array<{ id: number; name: string; browser_download_url: string }>;
  }>(`/repos/${GITHUB_REPOSITORY}/releases/tags/canary`);
  const fileName = `bun-${hostArtifactName()}.zip`;
  const asset = release.assets.find((asset) => asset.name === fileName);
  const sums = release.assets.find((asset) => asset.name === "SHASUMS256.txt");
  if (!asset || !sums) {
    throw new Error(`Bun canary has no build for this machine (${fileName}).`);
  }
  const hash = parseChecksumList(
    await fetchText(
      sums.browser_download_url,
      "Couldn't get canary checksums.",
    ),
  ).get(fileName);
  if (!hash) throw new Error(`Bun canary has no checksum for ${fileName}.`);
  return {
    url: asset.browser_download_url,
    fileName,
    checksum: `sha256:${hash}`,
    cacheKey: `canary-${asset.id}`,
    description: "Bun canary",
  };
}

/** How many of a pull request's commits to look through for a build */
const PULL_REQUEST_COMMITS_TO_TRY = 10;

async function pullRequestDownload(number: number): Promise<BunDownload> {
  const pull = await github<{
    head: { sha: string };
    merged: boolean;
    merge_commit_sha: string | null;
    commits: number;
  }>(`/repos/${GITHUB_REPOSITORY}/pulls/${number}`);

  // The newest commit first. Older commits are tried when its build isn't
  // ready, and a merged pull request also has the commit it landed as.
  const candidates = [pull.head.sha];
  if (pull.commits > 1) {
    const lastPage = Math.ceil(pull.commits / 100);
    const commits = await github<Array<{ sha: string }>>(
      `/repos/${GITHUB_REPOSITORY}/pulls/${number}/commits?per_page=100&page=${lastPage}`,
    );
    for (const commit of commits.reverse()) {
      if (!candidates.includes(commit.sha)) candidates.push(commit.sha);
    }
  }
  candidates.length = Math.min(candidates.length, PULL_REQUEST_COMMITS_TO_TRY);
  if (pull.merged && pull.merge_commit_sha) {
    candidates.push(pull.merge_commit_sha);
  }

  for (const sha of candidates) {
    const found = await buildkiteDownload(sha);
    if (found) {
      found.description = `Bun from pull request #${number} (commit ${sha.slice(0, 9)})`;
      return found;
    }
  }
  throw new Error(
    `Pull request #${number} in Bun's repository has no ${hostArtifactName()} build yet. ` +
      `Bun's CI may still be building it. See https://github.com/${GITHUB_REPOSITORY}/pull/${number}.`,
  );
}

interface BuildkiteJob {
  step_key?: string;
  base_path?: string;
}

/** The Bun build for this machine from the Buildkite build of `sha`, if there is one */
async function buildkiteDownload(
  sha: string,
): Promise<BunDownload | undefined> {
  const statuses = await github<
    Array<{ context: string; target_url: string | null }>
  >(`/repos/${GITHUB_REPOSITORY}/commits/${sha}/statuses?per_page=100`);
  const buildUrls = new Set(
    statuses
      .filter(
        (status) => status.context === "buildkite/bun" && status.target_url,
      )
      .map((status) => status.target_url!.split("#")[0]!),
  );

  const artifact = hostArtifactName();
  const stepKey = `${artifact}-build-bun`;
  const fileName = `bun-${artifact}.zip`;

  for (const buildUrl of buildUrls) {
    const buildId = buildUrl.split("/").at(-1);
    const jobs = await buildkiteJobs(buildId!);
    const job = jobs.find((job) => job.step_key === stepKey);
    if (!job?.base_path) continue;

    const response = await fetch(
      new URL(`${job.base_path}/artifacts`, "https://buildkite.com"),
    );
    if (!response.ok) continue;
    const artifacts = (await response.json()) as Array<{
      file_name: string;
      url: string;
      sha1sum: string;
    }>;
    const zip = artifacts.find((file) => file.file_name === fileName);
    if (!zip?.url) continue;

    return {
      url: new URL(zip.url, "https://buildkite.com").toString(),
      fileName,
      checksum: `sha1:${zip.sha1sum}`,
      cacheKey: `commit-${sha}`,
      description: `Bun from commit ${sha.slice(0, 9)}`,
    };
  }
  return undefined;
}

async function buildkiteJobs(buildId: string): Promise<BuildkiteJob[]> {
  const response = await fetch(`${BUILDKITE_PIPELINE}/builds/${buildId}.json`);
  if (!response.ok) return [];
  const build = (await response.json()) as { jobs?: BuildkiteJob[] };
  if (build.jobs?.length) return build.jobs;

  // Buildkite stopped listing jobs in the build itself in 2026; they have their own page
  const jobs = await fetch(`${BUILDKITE_PIPELINE}/builds/${buildId}/data/jobs`);
  if (!jobs.ok) return [];
  const data = (await jobs.json()) as { records?: BuildkiteJob[] };
  return data.records ?? [];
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
    throw new Error(
      `GitHub has nothing at ${path}. Check the pull request number or commit.`,
    );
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
