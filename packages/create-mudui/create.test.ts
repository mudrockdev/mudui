import { afterAll, describe, expect, test } from "bun:test";
import rootPackage from "../../package.json" with { type: "json" };
import { absolute, chooseBlocks, create, packageName } from "./index.ts";

const root = `${Bun.env.TMPDIR ?? Bun.env.TEMP ?? "/tmp"}/create-mudui-${crypto.randomUUID()}`;
afterAll(async () => {
  await Bun.$`rm -rf ${root}`.quiet();
});

const read = (path: string) => Bun.file(path).text();
const list = (dir: string) =>
  [...new Bun.Glob("**").scanSync({ cwd: dir, dot: true, onlyFiles: false })]
    .map((path) => path.replaceAll("\\", "/"))
    .sort();

describe("create-mudui", () => {
  test("scaffolds a minimal project", async () => {
    const dir = `${root}/My App`;
    const name = await create({ dir });
    expect(name).toBe("my-app");

    expect(list(dir)).toEqual([
      ".gitignore",
      "AGENTS.md",
      "README.md",
      "bunfig.toml",
      "package.json",
      "src",
      "src/App.svelte",
      "src/cli.ts",
      "src/main.ts",
      "svelte.config.ts",
      "tests",
      "tests/App.test.ts",
      "tests/cli.test.ts",
      "tsconfig.json",
    ]);

    const manifest = await Bun.file(`${dir}/package.json`).json();
    expect(manifest.name).toBe("my-app");
    expect(manifest.private).toBeUndefined();
    expect(manifest.dependencies).toBeUndefined();
    expect(Object.keys(manifest.devDependencies)).toEqual([
      "@types/bun",
      "mudui",
      "svelte",
    ]);
    expect(manifest.bin).toEqual({ "my-app": "dist/my-app.js" });
    expect(manifest.files).toEqual(["dist/my-app.js"]);
    expect(manifest.engines.bun).toStartWith(">=");
    expect(manifest.scripts.start).toBe("bun src/main.ts");
    expect(manifest.scripts.test).toBe("bun test");
    expect(manifest.scripts["test:aot"]).toBe(
      "bun test --aot --aot-allow-code-from-disk",
    );
    expect(manifest.scripts.check).toBe("bun check");
    expect(manifest.scripts.lint).toBe("bun lint");
    expect(manifest.scripts.format).toBe("bun fmt");
    expect(manifest.scripts.build).toBe("mudui build");
    expect(manifest.scripts["build:windows"]).toBe("mudui build windows");
    expect(manifest.scripts["build:linux"]).toBe("mudui build linux");
    expect(manifest.scripts["build:darwin"]).toBe("mudui build darwin");
    expect(manifest.scripts["build:npm"]).toBe("mudui build npm");
    expect(manifest.scripts["build:aot"]).toBe("mudui build --aot --trim");
    expect(manifest.scripts.prepublishOnly).toBe(
      "bun run test && bun run build:npm",
    );
    expect(await read(`${dir}/README.md`)).toStartWith("# my-app\n");
    expect(await read(`${dir}/AGENTS.md`)).toStartWith("# my-app\n");
    expect(await read(`${dir}/.gitignore`)).toBe(
      await read(`${import.meta.dir}/template/_gitignore`),
    );

    // no translations: only the README's pointer to them
    for (const file of ["README.md", "AGENTS.md"]) {
      expect(await read(`${dir}/${file}`)).not.toContain("<!--");
    }
    expect(await read(`${dir}/README.md`)).toContain("bun create mudui --i18n");
    expect(await read(`${dir}/README.md`)).not.toContain("messages/en.json");
    expect(await read(`${dir}/src/main.ts`)).not.toContain("mudui/i18n");
  });

  test("adds translations with i18n", async () => {
    const dir = `${root}/translated`;
    await create({ dir, i18n: true });

    const files = list(dir);
    for (const file of [
      "messages/en.json",
      "messages/tr.json",
      "project.inlang/settings.json",
      "project.inlang/paraglide.config.ts",
    ]) {
      expect(files).toContain(file);
    }
    // the same keys in every language
    const english = await Bun.file(`${dir}/messages/en.json`).json();
    const turkish = await Bun.file(`${dir}/messages/tr.json`).json();
    expect(Object.keys(turkish)).toEqual(Object.keys(english));

    const manifest = await Bun.file(`${dir}/package.json`).json();
    expect(Object.keys(manifest.devDependencies)).toEqual([
      "@types/bun",
      "@inlang/paraglide-js",
      "@inlang/plugin-message-format",
      "mudui",
      "svelte",
    ]);
    // the same versions that mudui itself is tested with
    for (const name of [
      "@inlang/paraglide-js",
      "@inlang/plugin-message-format",
    ] as const) {
      expect(manifest.devDependencies[name]).toBe(
        rootPackage.devDependencies[name],
      );
    }
    expect(manifest.scripts.i18n).toBe(
      "bunx --bun paraglide-js compile --silent",
    );
    expect(manifest.scripts.dev).toBe(
      "bun run i18n && bun --watch src/main.ts",
    );
    expect(manifest.scripts.test).toBe("bun run i18n && bun test");
    expect(manifest.scripts["build:npm"]).toBe(
      "bun run i18n && mudui build npm",
    );
    expect(manifest.scripts.format).toBe("bun fmt");

    expect(await read(`${dir}/src/main.ts`)).toContain(
      "connectParaglide(runtime)",
    );
    expect(await read(`${dir}/src/App.svelte`)).toContain("m.counter_title()");
    const readme = await read(`${dir}/README.md`);
    const agents = await read(`${dir}/AGENTS.md`);
    expect(readme).not.toContain("<!--");
    expect(agents).not.toContain("<!--");
    expect(readme).toContain("messages/en.json");
    expect(readme).not.toContain("bun create mudui --i18n");
    expect(agents).toContain(
      "build output in `dist/`, and the compiled messages in `src/paraglide/`.",
    );
    expect(agents).toContain("see the README.\n");
  });

  test("chooseBlocks keeps whole-line and inline blocks for one choice", () => {
    const text = [
      "a<!-- i18n --> b<!-- /i18n -->.",
      "<!-- i18n -->",
      "c",
      "<!-- /i18n -->",
      "<!-- no-i18n -->",
      "d",
      "<!-- /no-i18n -->",
      "e<!-- no-i18n --> f<!-- /no-i18n -->",
      "",
    ].join("\n");
    expect(chooseBlocks(text, true)).toBe("a b.\nc\ne\n");
    expect(chooseBlocks(text, false)).toBe("a.\nd\ne f\n");
  });

  test("uses the given mudui specifier", async () => {
    const dir = `${root}/custom`;
    await create({ dir, mudui: "file:../mudui.tgz" });
    const manifest = await Bun.file(`${dir}/package.json`).json();
    expect(manifest.devDependencies.mudui).toBe("file:../mudui.tgz");
  });

  test("refuses to overwrite a non-empty directory", async () => {
    const dir = `${root}/taken`;
    await create({ dir });
    await Bun.write(`${dir}/extra`, "");
    await expect(create({ dir })).rejects.toThrow("is not empty");
  });

  test("package names", () => {
    expect(packageName("/x/Hello World!")).toBe("hello-world");
    expect(packageName("/x/__")).toBe("mudui-app");
    expect(packageName("/x/tui.app")).toBe("tui.app");
  });

  test("paths are resolved against the current directory", () => {
    const cwd = process.cwd();
    expect(absolute("my-app")).toBe(`${cwd}/my-app`);
    expect(absolute("./a/../b#1 %x/")).toBe(`${cwd}/b#1 %x`);
    expect(absolute("/tmp/x/")).toBe("/tmp/x");
    expect(absolute(".")).toBe(cwd);
  });
});
