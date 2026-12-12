# Command line

`mudui/cli` parses command line arguments, in the style of [commander](https://www.npmjs.com/package/commander), with no dependencies. The types of options and arguments come from their flags:

```ts
import { command } from "mudui/cli";
import { render } from "mudui";
import App from "./App.svelte";

const { args, options } = command("my-app")
  .description("Opens files")
  .version("1.0.0") // -v, --version
  .argument("[file]", "file to open")
  .option("-d, --debug", "write debug logs")
  .option("-p, --port <port>", "port to listen on", {
    default: 4318,
    parse: Number,
    env: "PORT",
  })
  .option("-l, --level <level>", "log level", { choices: ["info", "debug"] })
  .option("--no-color", "disable colors")
  .parse(); // the process's arguments; prints help for -h, --help
// args: [string | undefined]
// options: { debug: boolean; port: number; level?: "info" | "debug"; color: boolean }

render(App, { props: { file: args[0], ...options } });
```

- Option flags: `-d, --debug` (boolean), `--no-color` (`color`, `true` unless given), `-p, --port <port>` (a value: `-p 80`, `-p80`, `--port=80`), `--log [file]` (an optional value, `true` without one), `--tag <tags...>` (one or more values). `--dry-run` is stored as `dryRun`.
- Option config: `default`, `parse` (converts the value; throw to reject it, the message is shown), `choices`, `env` (read when the option isn't given), `required`.
- Arguments: `<name>` (required), `[name]` (optional), `<name...>` / `[name...]` (the rest), with `default`, `parse` and `choices`.
- `.command(name, description)` adds a subcommand, which has its own arguments, options and `.action((...args, options, command) => {})`. Use `parseAsync()` for async actions, and `command.optsWithGlobals()` for the parent's options too.
- Invalid arguments print an error and exit with code 2; `.error(message)` does the same for checks after parsing. `.addHelpText("after", text)` extends the help.
- In tests, `.exitOverride()` throws a `CommandExit` instead of exiting, and `.configureOutput({ writeOut, writeErr })` captures the output.
- `.configureOutput({ colors: "auto" })` colours the help and errors when the output is a terminal. It's off by default.

## Colours

`colors` from `mudui/cli` styles text for the terminal, in the style of [chalk](https://www.npmjs.com/package/chalk), with Bun's own colour support:

```ts
import { colors, createColors } from "mudui/cli";

console.log(colors.green("✓ built"), "in 1.2s");
console.log(colors.bold.red("error:"), "the file doesn't exist");
console.log(
  colors.color("orange")("any CSS colour"),
  colors.hex("#8b5cf6")("or hex"),
);
console.log(colors.bgRgb(30, 58, 138).white(" info "));

const out = createColors({ level: options.color }); // for a --color / --no-color option
```

- Styles chain (`colors.bold.underline.cyan`) and nest: text after an inner style keeps the outer one.
- Styles: `bold`, `dim`, `italic`, `underline`, `inverse`, `hidden`, `strikethrough` and `overline`. Colours: `black`, `red`, `green`, `yellow`, `blue`, `magenta`, `cyan`, `white` and `gray`, their `…Bright` versions, and `bg…` for each.
- `color()`, `hex()` and `rgb()` take any colour `Bun.color` understands, and `bgColor()`, `bgHex()` and `bgRgb()` do the same for backgrounds. They are toned down to what the terminal shows: 16, 256 or millions of colours.
- `colors` is off when standard output isn't a terminal. It follows `NO_COLOR` and `FORCE_COLOR` (`1`, `2` or `3` for at least 16, 256 or millions of colours). `createColors({ level })` chooses: `true`, `false`, `"16"`, `"256"` or `"truecolor"`, or `createColors({ stream: process.stderr })` checks another output.
- `colors.strip(text)` removes the codes again.
