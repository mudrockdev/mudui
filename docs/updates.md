# Updates

`mudui/update` checks for new versions of an app and updates executables in place. It's optional: set it up in `main.ts` if you want it.

```ts
import { render } from "mudui";
import { autoUpdate, githubReleases } from "mudui/update";
import pkg from "../package.json" with { type: "json" };
import App from "./App.svelte";

const updates = autoUpdate({
  name: pkg.name,
  version: pkg.version,
  source: githubReleases({ repo: "me/my-app" }),
});

const app = render(App);
await app.waitUntilExit();
await updates.report(); // "my-app was updated from 1.2.0 to 1.2.3. The new version runs next time."
```

- It checks at most once a day (`checkInterval`), in the background, and prints nothing until `report()`, after the app has exited.
- Executables are replaced in place, all or nothing. Apps run by Bun, such as ones installed from npm, are told how to update instead.
- **Major updates are not installed on their own.** A major update is a change of the first number (1.x to 2.0), or of the second before 1.0 (0.3 to 0.4). It is reported instead. Set `allowMajor: true` to install them, or call `updater.install(version, { allowMajor: true })` when the user asks, for example from an `update --major` command.
- Downloads must match a checksum (`requireChecksum`, on by default). Add your own check, such as a signature, with `verify(file, release)`.
- People can turn checks off with the `NO_UPDATE_NOTIFIER` environment variable; they are also off when `CI` is set.

Sources:

- `githubReleases({ repo })`: releases tagged with a version (`v1.2.0`). By default it looks for the files `mudui build` writes: the executable for the machine (`my-app-linux-x64`, or a `.zip` or `.tar.gz` of it) and `SHASUMS256.txt`. `asset` and `checksums` change the names.
- `npmRegistry()`: versions on npm. They can't be installed in place, so people are told the `bun i -g` command.
- `jsonManifest({ url })`: a JSON file on your own server, with a download and checksum per target.
- Your own: any object with `releases()`, returning `{ version, download, checksum }` for each release. `download` can be a URL or a function that returns the bytes, and `checksum` can be `"sha256:…"`, `{ algorithm, hash }` or a function.

For more control, `createUpdater()` gives you `check()`, `install()` and `canInstall`, without the automatic behaviour.
