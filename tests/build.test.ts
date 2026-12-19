import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import {
  build,
  bunBuildConfig,
  hostTarget,
  parseBunVersion,
  parseTarget,
  resolveBuildOptions,
  targetName,
  type CompileOptions,
} from "../src/lib/build/index.ts";
import {
  extractFile,
  formatChecksumList,
  parseChecksum,
  parseChecksumList,
  verifyChecksum,
} from "../src/lib/internal/files.ts";

const directories: string[] = [];
afterAll(async () => {
  for (const directory of directories) {
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * A new empty directory. `insideRepository` puts it under `tests/`, so that
 * builds can find svelte in the repository's node_modules.
 */
async function temporaryDirectory(insideRepository = false): Promise<string> {
  const parent = insideRepository ? import.meta.dir : tmpdir();
  const directory = await mkdtemp(join(parent, ".mudui-build-test-"));
  directories.push(directory);
  return directory;
}

describe("targets", () => {
  test("a platform gets its usual architecture", () => {
    expect(parseTarget("linux")).toMatchObject({
      platform: "linux",
      arch: "x64",
    });
    expect(parseTarget("windows")).toMatchObject({
      platform: "windows",
      arch: "x64",
    });
    expect(parseTarget("darwin")).toMatchObject({
      platform: "darwin",
      arch: "arm64",
    });
    expect(parseTarget("macos")).toMatchObject({ platform: "darwin" });
  });

  test("architectures and variants", () => {
    expect(targetName(parseTarget("linux-aarch64"))).toBe("linux-arm64");
    expect(targetName(parseTarget("linux-x64-musl"))).toBe("linux-x64-musl");
    expect(targetName(parseTarget("windows-x64-baseline"))).toBe(
      "windows-x64-baseline",
    );
    expect(parseTarget("npm")).toEqual({ kind: "npm" });
  });

  test("current is this machine", () => {
    expect(parseTarget("current")).toEqual(hostTarget());
    expect(parseTarget(targetName(hostTarget()))).toMatchObject({ host: true });
  });

  test("mistakes are explained", () => {
    expect(() => parseTarget("linuks")).toThrow("is not a build target");
    expect(() => parseTarget("darwin-musl")).toThrow("is not a build target");
    expect(() => parseTarget("linux-arm64-baseline")).toThrow("only for x64");
  });
});

describe("Bun versions", () => {
  test("releases and latest", () => {
    expect(parseBunVersion("current")).toEqual({ kind: "current" });
    expect(parseBunVersion("latest")).toEqual({ kind: "latest" });
    for (const spec of ["1.5.0", "v1.5.0", "bun-v1.5.0"]) {
      expect(parseBunVersion(spec)).toEqual({
        kind: "release",
        tag: "bun-v1.5.0",
      });
    }
  });

  test("canary, pull requests and commits are not supported", () => {
    for (const spec of ["canary", "#45631", "pr:45631", "b4928cb"]) {
      expect(() => parseBunVersion(spec)).toThrow("is not a Bun version");
    }
  });

  test("paths and mistakes", () => {
    expect(parseBunVersion("./bin/bun")).toMatchObject({ kind: "path" });
    expect(() => parseBunVersion("nightly")).toThrow("is not a Bun version");
  });
});

describe("Bun.build config", () => {
  test("executables for other platforms name their target", async () => {
    const options = await resolveBuildOptions({
      name: "app",
      root: "/project",
    });
    const config = bunBuildConfig(options, parseTarget("linux-arm64-musl"));
    const compile = config.compile as CompileOptions;
    expect(compile.target).toBe("bun-linux-arm64-musl");
    expect(compile.outfile).toBe(
      join("/project", "dist", "app-linux-arm64-musl"),
    );
    expect(compile.autoloadBunfig).toBe(false);
    expect(config.conditions).toEqual(["svelte-custom-renderer"]);
  });

  test("this machine's executable uses the running Bun, as AOT needs", async () => {
    const options = await resolveBuildOptions({
      name: "app",
      aot: true,
      trim: true,
    });
    const compile = bunBuildConfig(options, hostTarget())
      .compile as CompileOptions;
    expect(compile.target).toBeUndefined();
    expect(compile.aot).toBe(true);
    expect(compile.trim).toBe(true);
  });

  test("extra options win over mudui's", async () => {
    const options = await resolveBuildOptions({
      name: "app",
      compile: { autoloadBunfig: true },
      config: { minify: false },
    });
    const config = bunBuildConfig(options, parseTarget("windows"));
    expect((config.compile as CompileOptions).autoloadBunfig).toBe(true);
    expect((config.compile as CompileOptions).outfile).toEndWith(
      "app-windows-x64.exe",
    );
    expect(config.minify).toBe(false);
  });

  test("the name comes from package.json, without its scope", async () => {
    const root = await temporaryDirectory();
    await Bun.write(
      join(root, "package.json"),
      JSON.stringify({ name: "@me/tool" }),
    );
    expect((await resolveBuildOptions({ root })).name).toBe("tool");
  });
});

describe("build", () => {
  test("builds the npm file and an executable with checksums", async () => {
    const root = await temporaryDirectory(true);
    await Bun.write(
      join(root, "package.json"),
      JSON.stringify({ name: "hello" }),
    );
    await Bun.write(
      join(root, "src/main.ts"),
      `import Hello from "./Hello.svelte";\nconsole.log(typeof Hello);\n`,
    );
    await Bun.write(join(root, "src/Hello.svelte"), `<txt>Hello</txt>\n`);

    const logs: string[] = [];
    const outputs = await build({
      root,
      targets: ["npm", "current"],
      log: (message) => logs.push(message),
    });

    expect(outputs.map((output) => targetName(output.target))).toEqual([
      "npm",
      targetName(hostTarget()),
    ]);
    const script = await Bun.file(join(root, "dist/hello.js")).text();
    expect(script).toStartWith("#!/usr/bin/env bun");

    const executable = outputs[1]!;
    const sums = parseChecksumList(
      await Bun.file(join(root, "dist/SHASUMS256.txt")).text(),
    );
    expect([...sums.values()]).toEqual([executable.sha256!]);

    const run = Bun.spawnSync([executable.path]);
    expect(run.stdout.toString().trim()).toBe("function");
    expect(logs[0]).toBe("Building npm…");
  }, 60_000);

  test("the npm file has one shebang, also when the entry point has its own", async () => {
    for (const entry of ["", "#!/usr/bin/env bun\n"]) {
      const root = await temporaryDirectory(true);
      await Bun.write(
        join(root, "package.json"),
        JSON.stringify({ name: "cli" }),
      );
      await Bun.write(
        join(root, "src/main.ts"),
        `${entry}console.log("ran");\n`,
      );
      await build({ root, targets: ["npm"], log: false });

      const file = join(root, "dist/cli.js");
      const script = await Bun.file(file).text();
      expect(script).toStartWith("#!/usr/bin/env bun\n");
      expect(script.match(/^#!/gm)).toHaveLength(1);
      const run = Bun.spawnSync([process.execPath, file]);
      expect(run.stdout.toString().trim()).toBe("ran");
    }
  }, 60_000);

  test("AOT refuses other platforms before building anything", async () => {
    const other = hostTarget().platform === "linux" ? "windows" : "linux";
    await expect(
      build({ targets: [other], aot: true, log: false }),
    ).rejects.toThrow("only work for the machine that builds them");
  });

  test("a missing entry point is explained", async () => {
    const root = await temporaryDirectory();
    await expect(build({ root, name: "x", log: false })).rejects.toThrow(
      "doesn't exist",
    );
  });
});

describe("files", () => {
  test("checksums", () => {
    const bytes = new TextEncoder().encode("hello");
    const sha256 =
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    expect(parseChecksum(sha256)).toEqual({
      algorithm: "sha256",
      hash: sha256,
    });
    verifyChecksum(bytes, `sha256:${sha256.toUpperCase()}`, "hello.txt");
    verifyChecksum(
      bytes,
      "sha1:aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d",
      "hello.txt",
    );
    expect(() => verifyChecksum(bytes, "sha256:00", "hello.txt")).toThrow(
      "checksum of hello.txt is wrong",
    );
    expect(() => parseChecksum("md5:abc")).toThrow("is not a checksum");
  });

  test("checksum lists", () => {
    const list = parseChecksumList("abc  b.zip\nDEF *a.zip\n\nnot a line\n");
    expect([...list]).toEqual([
      ["b.zip", "abc"],
      ["a.zip", "def"],
    ]);
    expect(formatChecksumList(list)).toBe("def  a.zip\nabc  b.zip\n");
  });

  test("takes a file out of a tar.gz archive", async () => {
    const archive = await new Bun.Archive(
      { "app/README": "read me", "app/bin/app": "binary" },
      { compress: "gzip" },
    ).bytes();
    const file = await extractFile(archive, (path) => path.endsWith("/app"));
    expect(new TextDecoder().decode(file)).toBe("binary");
    await expect(extractFile(archive, () => false)).rejects.toThrow(
      "It has: app/README, app/bin/app",
    );
  });
});
