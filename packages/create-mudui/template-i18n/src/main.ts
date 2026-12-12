import { render } from "mudui";
import { connectParaglide } from "mudui/i18n";
import App from "./App.svelte";
import { cli } from "./cli.ts";
import * as runtime from "./paraglide/runtime.js";

// prints help or the version and exits for --help and --version, or an error for bad arguments
const { options } = cli.parse();

// start in the terminal's language, and redraw when the language changes
connectParaglide(runtime);

const app = render(App, { props: { step: options.step } });
await app.waitUntilExit();
