# Translations

`mudui/i18n` translates apps with [Paraglide JS](https://paraglidejs.com) and the [inlang message format](https://inlang.com/m/reootnfj/plugin-inlang-messageFormat). It is optional: only install Paraglide if your app needs translations.

`bun create mudui --i18n` starts a new project with all of this set up. For an existing app:

```sh
bun add -d @inlang/paraglide-js
```

Paraglide compiles your messages into typed functions (`m.greeting({ name })`) and keeps track of the locale. mudui adds what a terminal needs: the text on screen updates when the locale changes, and the `custom-terminal` strategy picks the locale from the terminal's language.

The messages live in an inlang project next to `package.json`:

**project.inlang/settings.json**

```json
{
  "$schema": "https://inlang.com/schema/project-settings",
  "baseLocale": "en",
  "locales": ["en", "tr"],
  "modules": [
    "https://cdn.jsdelivr.net/npm/@inlang/plugin-message-format@4/dist/index.js"
  ],
  "plugin.inlang.messageFormat": { "pathPattern": "./messages/{locale}.json" }
}
```

**project.inlang/paraglide.config.ts**

```ts
import { defineConfig } from "@inlang/paraglide-js";

export default defineConfig({
  outdir: "./src/paraglide",
  strategy: ["globalVariable", "custom-terminal", "baseLocale"],
});
```

**messages/en.json** and **messages/tr.json**

```json
{ "greeting": "Hello, {name}!" }
```

```json
{ "greeting": "Merhaba, {name}!" }
```

Compile the messages into `src/paraglide` before running or building the app:

```json
"scripts": {
  "i18n": "bunx --bun paraglide-js compile",
  "dev": "bun run i18n && bun --watch src/main.ts",
  "build": "bun run i18n && mudui build"
}
```

Connect the compiled runtime before rendering, then use the messages in components:

```ts
import { render } from "mudui";
import { connectParaglide } from "mudui/i18n";
import * as runtime from "./paraglide/runtime.js";
import App from "./App.svelte";

connectParaglide(runtime);
render(App);
```

```svelte
<script lang="ts">
  import { Button } from "mudui";
  import { m } from "./paraglide/messages.js";
  import { getLocale, setLocale } from "./paraglide/runtime.js";
</script>

<txt>{m.greeting({ name: "Ada" })}</txt>
<Button
  label="Türkçe"
  onclick={() => setLocale(getLocale() === "tr" ? "en" : "tr")}
/>
```

- The `custom-terminal` strategy reads `LANGUAGE`, `LC_ALL`, `LC_MESSAGES` and `LANG`, the same way gettext does. `tr_TR.UTF-8` matches `tr-TR` first and then `tr`. When none of them are set, as is common on Windows and macOS, it uses the system locale. `LANG=C` means no translation, so the base locale is used.
- `setLocale` redraws every message on screen, and anything else that calls `getLocale()` while rendering, such as `new Intl.NumberFormat(getLocale())`. With `globalVariable` first in the strategy list, the choice lasts until the app exits. To remember it between runs, write a strategy with Paraglide's `defineCustomClientStrategy` that saves it, for example to a config file, and list it first.
- `src/paraglide` is generated JavaScript with type declarations and its own `.gitignore`. Compile it in CI before type checking. While working on translations, `bunx --bun paraglide-js compile --watch` recompiles when a message file changes.
- The settings above download the message format plugin on the first compile and cache it in `project.inlang/cache`. To compile without a network, run `bun add -d @inlang/plugin-message-format` and list `./node_modules/@inlang/plugin-message-format/dist/index.js` in `modules` instead. The path is relative to the folder that contains `project.inlang`. If the plugin can't be loaded, Paraglide still reports success but compiles no messages.
- The few words that mudui's components show on their own can all be replaced, so you can pass translated messages to them: `emptyText` on `Select`, `MultiSelect`, `Combobox` and `Table`; `placeholder` on `Combobox`; `title`, `placeholder` and `emptyText` on `CommandPalette`; `onText` and `offText` on `Switch`; and `title`, `confirmLabel`, `cancelLabel` and `okLabel` in the `useDialog()` options.
- The [taskboard example](../examples/taskboard) is translated into Turkish. It has a language setting that is saved with the tasks, written as one more Paraglide strategy in `src/lib/language.ts`.
