import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import {
  executableFileName,
  hostTarget,
  targetName,
} from "../src/lib/build/targets.ts";
import { hashBytes } from "../src/lib/internal/files.ts";
import {
  autoUpdate,
  createUpdater,
  githubReleases,
  isMajorUpdate,
  jsonManifest,
  npmRegistry,
  versionFromTag,
  type UpdateSource,
} from "../src/lib/update/index.ts";

const target = targetName(hostTarget());
const executableName = executableFileName("app", hostTarget());

/** Files the fake server has, by path */
let files = new Map<string, string | Uint8Array<ArrayBuffer>>();

/** A fake GitHub and file server */
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    const body = files.get(path);
    return body === undefined
      ? new Response("not found", { status: 404 })
      : new Response(body);
  },
});
const base = server.url.origin;

/** This test's own directory, for the pretend executable and the saved checks */
let directory: string;
const directories: string[] = [];
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "mudui-update-test-"));
  directories.push(directory);
  files = new Map();
});
afterAll(async () => {
  server.stop(true);
  for (const path of directories)
    await rm(path, { recursive: true, force: true });
});

/** Publishes GitHub releases on the fake server, each with an executable for this machine */
function publishGithubReleases(
  versions: string[],
  options: { checksums?: boolean; archive?: Uint8Array<ArrayBuffer> } = {},
) {
  const releases = versions.map((version) => {
    const name = options.archive ? `${executableName}.tar.gz` : executableName;
    const content = options.archive ?? `app ${version}`;
    files.set(`/download/${version}/${name}`, content);
    const bytes =
      typeof content === "string" ? new TextEncoder().encode(content) : content;
    files.set(
      `/download/${version}/SHASUMS256.txt`,
      `${hashBytes(bytes, "sha256")}  ${name}\n`,
    );
    const assets = [
      { name, browser_download_url: `${base}/download/${version}/${name}` },
    ];
    if (options.checksums !== false) {
      assets.push({
        name: "SHASUMS256.txt",
        browser_download_url: `${base}/download/${version}/SHASUMS256.txt`,
      });
    }
    return {
      tag_name: `v${version}`,
      draft: false,
      prerelease: false,
      html_url: `https://github.com/me/app/releases/tag/v${version}`,
      body: null,
      assets,
    };
  });
  files.set("/repos/me/app/releases", JSON.stringify(releases));
}

const github = () => githubReleases({ repo: "me/app", apiUrl: base });

/** An updater for a pretend executable in the test's directory */
async function testUpdater(
  version: string,
  options: Partial<Parameters<typeof createUpdater>[0]> = {},
) {
  const executablePath = join(directory, executableName);
  await Bun.write(executablePath, `app ${version}`);
  const updater = createUpdater({
    name: "app",
    version,
    source: github(),
    executablePath,
    cacheDir: directory,
    ...options,
  });
  return { updater, executablePath };
}

describe("versions", () => {
  test("version numbers in tags", () => {
    expect(versionFromTag("v1.2.3")).toBe("1.2.3");
    expect(versionFromTag("my-app@2.0.0-beta.1")).toBe("2.0.0-beta.1");
    expect(versionFromTag("release")).toBeUndefined();
  });

  test("major updates", () => {
    expect(isMajorUpdate("1.4.2", "1.9.0")).toBe(false);
    expect(isMajorUpdate("1.4.2", "2.0.0")).toBe(true);
    expect(isMajorUpdate("1.4.2", "2.0.0-beta.1")).toBe(true);
    // before 1.0, the second number is the major one
    expect(isMajorUpdate("0.3.1", "0.3.9")).toBe(false);
    expect(isMajorUpdate("0.3.1", "0.4.0")).toBe(true);
    expect(isMajorUpdate("2.0.0", "1.0.0")).toBe(false);
  });
});

describe("check", () => {
  test("offers the newest minor update and reports the major one", async () => {
    publishGithubReleases(["1.0.0", "1.1.0", "1.2.0", "2.0.0"]);
    const { updater } = await testUpdater("1.0.0");
    const check = await updater.check();
    expect(check.latest).toBe("2.0.0");
    expect(check.update?.version).toBe("1.2.0");
    expect(check.major?.version).toBe("2.0.0");
    expect(check.cached).toBe(false);
  });

  test("allowMajor offers the major update", async () => {
    publishGithubReleases(["1.2.0", "2.0.0"]);
    const { updater } = await testUpdater("1.0.0", { allowMajor: true });
    const check = await updater.check();
    expect(check.update?.version).toBe("2.0.0");
    expect(check.major).toBeNull();
  });

  test("reuses a recent answer", async () => {
    publishGithubReleases(["1.1.0"]);
    const { updater } = await testUpdater("1.0.0");
    await updater.check();
    files.clear(); // the source is gone, so only the saved answer can work
    const check = await updater.check();
    expect(check.cached).toBe(true);
    expect(check.update?.version).toBe("1.1.0");
    await expect(updater.check({ force: true })).rejects.toThrow(
      "Couldn't list the releases",
    );
  });

  test("leaves out pre-releases unless asked", async () => {
    publishGithubReleases(["1.1.0", "1.2.0-beta.1"]);
    const stable = await testUpdater("1.0.0");
    expect((await stable.updater.check()).update?.version).toBe("1.1.0");
    const beta = await testUpdater("1.0.0", {
      prerelease: true,
      checkInterval: 0,
    });
    expect((await beta.updater.check()).update?.version).toBe("1.2.0-beta.1");
  });
});

describe("install", () => {
  test("replaces the executable", async () => {
    publishGithubReleases(["1.0.0", "1.0.1"]);
    const { updater, executablePath } = await testUpdater("1.0.0");
    const release = await updater.install();
    expect(release?.version).toBe("1.0.1");
    expect(await Bun.file(executablePath).text()).toBe("app 1.0.1");
  });

  test("takes the executable out of an archive", async () => {
    const archive = await new Bun.Archive(
      { [`app/${executableName}`]: "app from archive", "app/README.md": "hi" },
      { compress: "gzip" },
    ).bytes();
    publishGithubReleases(["1.0.1"], { archive });
    const { updater, executablePath } = await testUpdater("1.0.0");
    await updater.install();
    expect(await Bun.file(executablePath).text()).toBe("app from archive");
  });

  test("won't install a major update unless allowed", async () => {
    publishGithubReleases(["2.0.0"]);
    const { updater, executablePath } = await testUpdater("1.0.0");
    expect(await updater.install()).toBeNull();
    await expect(updater.install("2.0.0")).rejects.toThrow("is a major update");
    await updater.install("2.0.0", { allowMajor: true });
    expect(await Bun.file(executablePath).text()).toBe("app 2.0.0");
  });

  test("refuses a download with a wrong checksum", async () => {
    publishGithubReleases(["1.0.1"]);
    files.set(`/download/1.0.1/${executableName}`, "tampered");
    const { updater, executablePath } = await testUpdater("1.0.0");
    await expect(updater.install()).rejects.toThrow("checksum");
    expect(await Bun.file(executablePath).text()).toBe("app 1.0.0");
  });

  test("refuses a download without a checksum, unless told otherwise", async () => {
    publishGithubReleases(["1.0.1"], { checksums: false });
    const { updater } = await testUpdater("1.0.0");
    await expect(updater.install()).rejects.toThrow("has no checksum");

    const trusting = await testUpdater("1.0.0", { requireChecksum: false });
    expect((await trusting.updater.install())?.version).toBe("1.0.1");
  });

  test("runs your own check", async () => {
    publishGithubReleases(["1.0.1"]);
    const seen: string[] = [];
    const { updater, executablePath } = await testUpdater("1.0.0", {
      verify(file, release) {
        seen.push(`${release.version}: ${new TextDecoder().decode(file)}`);
        return false;
      },
    });
    await expect(updater.install()).rejects.toThrow("failed the update check");
    expect(seen).toEqual(["1.0.1: app 1.0.1"]);
    expect(await Bun.file(executablePath).text()).toBe("app 1.0.0");
  });

  test("a script run by Bun is told how to update", async () => {
    const updater = createUpdater({
      name: "app",
      version: "1.0.0",
      source: github(),
      cacheDir: directory,
    });
    expect(updater.canInstall).toBe(false);
    await expect(updater.install()).rejects.toThrow("bun i -g app@latest");
  });
});

describe("sources", () => {
  test("a custom source with its own download and checksum", async () => {
    const content = new TextEncoder().encode("custom build");
    const source: UpdateSource = {
      async releases(context) {
        expect(context.target).toBe(target);
        return [
          {
            version: "3.1.0",
            download: async () => content,
            checksum: {
              algorithm: "sha512",
              hash: hashBytes(content, "sha512"),
            },
          },
        ];
      },
    };
    const { updater, executablePath } = await testUpdater("3.0.0", { source });
    await updater.install();
    expect(await Bun.file(executablePath).text()).toBe("custom build");
  });

  test("a JSON manifest with relative links", async () => {
    files.set(`/files/${executableName}`, "from manifest");
    files.set(
      "/updates/app.json",
      JSON.stringify({
        version: "1.5.0",
        files: {
          [target]: {
            url: `../files/${executableName}`,
            checksum: `sha256:${hashBytes(new TextEncoder().encode("from manifest"), "sha256")}`,
          },
        },
      }),
    );
    const { updater, executablePath } = await testUpdater("1.0.0", {
      source: jsonManifest({ url: `${base}/updates/app.json` }),
    });
    await updater.install();
    expect(await Bun.file(executablePath).text()).toBe("from manifest");
  });

  test("the npm registry only reports versions", async () => {
    files.set(
      "/app",
      JSON.stringify({
        versions: {
          "1.0.0": {},
          "1.3.0": {},
          "1.4.0": { deprecated: "broken" },
        },
      }),
    );
    const { updater } = await testUpdater("1.0.0", {
      source: npmRegistry({ registry: base }),
    });
    const check = await updater.check();
    expect(check.update?.version).toBe("1.3.0");
    expect(check.update?.download).toBeUndefined();
  });
});

describe("autoUpdate", () => {
  const quiet = { timeout: 5000, print: () => {} };

  test("installs a minor update and says so", async () => {
    publishGithubReleases(["1.0.1"]);
    const executablePath = join(directory, executableName);
    await Bun.write(executablePath, "app 1.0.0");
    const updates = autoUpdate({
      name: "app",
      version: "1.0.0",
      source: github(),
      executablePath,
      cacheDir: directory,
      enabled: true,
    });
    const printed: string[] = [];
    const result = await updates.report({
      print: (text) => printed.push(text),
    });
    expect(result?.status).toBe("installed");
    expect(printed).toEqual([
      "app was updated from 1.0.0 to 1.0.1. The new version runs next time.",
    ]);
  });

  test("reports a major update without installing it", async () => {
    publishGithubReleases(["2.0.0"]);
    const executablePath = join(directory, executableName);
    await Bun.write(executablePath, "app 1.0.0");
    const updates = autoUpdate({
      name: "app",
      version: "1.0.0",
      source: github(),
      executablePath,
      cacheDir: directory,
      enabled: true,
      updateCommand: "app update --major",
    });
    const result = await updates.report(quiet);
    expect(result?.status).toBe("major-available");
    expect(updates.message(result!)).toContain(
      "Update with: app update --major",
    );
    expect(await Bun.file(executablePath).text()).toBe("app 1.0.0");
  });

  test("a failed install is reported", async () => {
    publishGithubReleases(["1.0.1"]);
    files.set(`/download/1.0.1/${executableName}`, "tampered");
    const executablePath = join(directory, executableName);
    await Bun.write(executablePath, "app 1.0.0");
    const updates = autoUpdate({
      name: "app",
      version: "1.0.0",
      source: github(),
      executablePath,
      cacheDir: directory,
      enabled: true,
    });
    const result = await updates.report(quiet);
    expect(result?.status).toBe("failed");
    expect(updates.message(result!)).toStartWith(
      "app couldn't update to 1.0.1: The sha256 checksum",
    );
    expect(await Bun.file(executablePath).text()).toBe("app 1.0.0");
  });

  test("can be turned off", async () => {
    const updates = autoUpdate({
      name: "app",
      version: "1.0.0",
      source: github(),
      enabled: false,
    });
    expect((await updates.report(quiet))?.status).toBe("disabled");
  });

  test("a failed check is quiet", async () => {
    const updates = autoUpdate({
      name: "app",
      version: "1.0.0",
      source: github(), // the fake server has no releases, so this fails
      cacheDir: directory,
      enabled: true,
    });
    const result = await updates.report(quiet);
    expect(result?.status).toBe("failed");
    expect(updates.message(result!)).toBeNull();
  });
});
