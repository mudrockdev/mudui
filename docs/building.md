# Building

`mudui build` (from `mudui/build`) compiles the `.svelte` files for the terminal and bundles the app into `dist/`: single executables, which run without Bun installed, or one JavaScript file for npm.

```sh
mudui build                       # an executable for this machine
mudui build linux darwin windows  # cross-compiled: linux-x64, darwin-arm64, windows-x64.exe
mudui build linux-arm64-musl      # any architecture and variant
mudui build npm                   # dist/<name>.js, which runs on Bun, for `bun publish`
mudui build --trim                # leave the parts of Bun the app doesn't use out
```

Executables are named `<name>-<target>` and listed with their SHA-256 hashes in `dist/SHASUMS256.txt`.

**Ahead of time.** `mudui build --aot` uses Bun's new ahead-of-time compiler, which turns the app into machine code. The executable starts faster and is smaller (the starter's counter goes from 109 MB to 81 MB). It's experimental: so far only Bun canary has the compiler, it only builds for the machine it runs on, and type errors stop the build.

**Any Bun.** `--bun` picks the Bun that builds the app: `canary`, `latest`, a release (`1.4.5`), a pull request in Bun's repository (`#12345`), a commit (`3f9a1c2`), or the path of an executable. mudui downloads that build once into its cache, checks its checksum, and runs the build again with it. Your own Bun stays as it is. Pull requests and commits come from Bun's CI, as with Bun's own `bun-pr` tool. Set `GITHUB_TOKEN` if GitHub's rate limit gets in the way.

```sh
mudui build --aot --bun canary
```

**From a script.** Everything the command does is a function you can call and change:

```ts
// build.ts, run with `bun build.ts`
import { build } from "mudui/build";

await build({
  targets: ["linux", "darwin", "windows", "npm"],
  bun: "canary",
  compile: { assets: ["./themes"] }, // any Bun.build compile option
  config: { define: { "process.env.DEBUG": "false" } }, // any Bun.build option
});
```

`bunBuildConfig(options, target)` returns the `Bun.build` config for a target, if you'd rather call `Bun.build` yourself. `parseTarget()`, `installBun()` and `useBun()` are exported too.
