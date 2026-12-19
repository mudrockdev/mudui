/**
 * Command line parsing, in the style of commander, with no dependencies.
 * Option and argument types are inferred from their flags.
 *
 * ```ts
 * const { args, options } = command("my-app")
 *   .description("Does things")
 *   .version("1.0.0")
 *   .argument("[file]", "file to open")
 *   .option("-p, --port <port>", "port to listen on", { default: 4318, parse: Number })
 *   .option("--no-color", "disable colors")
 *   .parse();
 * // args: [string | undefined], options: { port: number; color: boolean }
 * ```
 *
 * Subcommands get their own arguments, options and action:
 *
 * ```ts
 * const program = command("my-app");
 * program
 *   .command("serve", "start the server")
 *   .argument("<dir>")
 *   .action((dir, options) => serve(dir));
 * await program.parseAsync();
 * ```
 *
 * Colour output with `colors` (in the style of chalk), and colour the help and
 * errors with `configureOutput({ colors: "auto" })`.
 *
 * @module mudui/cli
 */

import { createColors, type Colors } from "./colors.js";

export {
  colorLevel,
  colors,
  createColors,
  type ColorValue,
  type Colors,
  type ColorsOptions,
  type StyleName,
} from "./colors.js";

// ---- types inferred from flags --------------------------------------------------------------

type Simplify<T> = { [K in keyof T]: T[K] } & {};

type Camel<S extends string> = S extends `${infer Head}-${infer Tail}`
  ? `${Head}${Capitalize<Camel<Tail>>}`
  : S;
type FirstWord<S extends string> = S extends `${infer W} ${string}`
  ? W
  : S extends `${infer W},${string}`
    ? W
    : S;
type FlagName<F extends string> = F extends `${string}--${infer Long}`
  ? FirstWord<Long>
  : F extends `-${infer Short}`
    ? FirstWord<Short>
    : never;

/** The key an option is stored under: `--dry-run` → `dryRun`, `--no-color` → `color` */
export type OptionKey<F extends string> =
  FlagName<F> extends `no-${infer Name}` ? Camel<Name> : Camel<FlagName<F>>;

type Kind<F extends string> = F extends
  `${string}<${string}...>${string}` | `${string}[${string}...]${string}`
  ? "variadic"
  : F extends `${string}<${string}>${string}`
    ? "required"
    : F extends `${string}[${string}]${string}`
      ? "optional"
      : "flag";

type Parsed<C> = C extends { parse: (value: string) => infer R }
  ? R
  : C extends { choices: readonly (infer X)[] }
    ? X
    : string;
type WithDefault<C, T> = C extends { default: infer D }
  ? T | D
  : C extends { required: true }
    ? T
    : T | undefined;

/** The type of an option's value, from its flags and config */
export type OptionValue<F extends string, C> =
  Kind<F> extends "flag"
    ? boolean
    : WithDefault<
        C,
        Kind<F> extends "variadic"
          ? Parsed<C>[]
          : Kind<F> extends "optional"
            ? Parsed<C> | true
            : Parsed<C>
      >;

/** Options that may have no value are optional keys, as they're left out */
type OptionRecord<K extends string, V> = undefined extends V
  ? { [P in K]?: Exclude<V, undefined> }
  : { [P in K]: V };

/** The type of an argument's value, from its spec (`<name>`, `[name]`, `<name...>`) and config */
export type ArgumentValue<
  S extends string,
  C,
> = S extends `${string}...${string}`
  ? Parsed<C>[] | (C extends { default: infer D } ? D : never)
  : S extends `<${string}>`
    ? Parsed<C>
    : WithDefault<C, Parsed<C>>;

export interface ArgumentConfig {
  /** Value when the argument isn't given */
  default?: unknown;
  /** Converts the value (each value, for variadic ones). Throw to reject it; the message is shown. */
  parse?: (value: string) => unknown;
  /** Allowed values */
  choices?: readonly string[];
}

export interface OptionConfig extends ArgumentConfig {
  /** Environment variable to read when the option isn't given */
  env?: string;
  /** Fail unless the option has a value (from the command line, `env` or `default`) */
  required?: boolean;
}

export interface ParseResult<A extends unknown[], O> {
  args: A;
  options: O;
}

export interface OutputConfig {
  /** Help and version (default: stdout) */
  writeOut?: (text: string) => void;
  /** Errors (default: stderr) */
  writeErr?: (text: string) => void;
  /**
   * Colour the help and errors: `true`, `false`, or `"auto"` for colour when
   * the output is a terminal that shows it (see `colorLevel`). Default `false`.
   */
  colors?: boolean | "auto";
}

/** Thrown instead of exiting after `exitOverride()` */
export class CommandExit extends Error {
  constructor(
    readonly exitCode: number,
    readonly code: "help" | "version" | "error",
    message: string,
  ) {
    super(message);
    this.name = "CommandExit";
  }
}

// ---- runtime definitions --------------------------------------------------------------------

interface OptionDef {
  /** e.g. `-p, --port <port>`, or `    --host <host>` without a short flag */
  display: string;
  description: string;
  short?: string;
  long?: string;
  key: string;
  kind: "flag" | "required" | "optional" | "variadic";
  negate: boolean;
  config: OptionConfig;
}

interface ArgumentDef {
  name: string;
  spec: string;
  description: string;
  required: boolean;
  variadic: boolean;
  config: ArgumentConfig;
}

interface Settings {
  exitOverride: boolean;
  writeOut: (text: string) => void;
  writeErr: (text: string) => void;
  /** Styles for help and errors; without colour unless `configureOutput({ colors })` asks */
  style: Colors;
}

const camel = (s: string) =>
  s.replace(/-+([a-z0-9])/gi, (_, c: string) => c.toUpperCase());

function parseFlags(
  flags: string,
  description: string,
  config: OptionConfig,
): OptionDef {
  let short: string | undefined;
  let long: string | undefined;
  let value: string | undefined;
  for (const part of flags.split(/[\s,|]+/).filter(Boolean)) {
    if (part.startsWith("<") || part.startsWith("[")) value = part;
    else if (part.startsWith("--") && part.length > 2) long = part.slice(2);
    else if (part.startsWith("-") && part.length === 2) short = part.slice(1);
    else throw new Error(`invalid option flags '${flags}'`);
  }
  if (short === undefined && long === undefined)
    throw new Error(`invalid option flags '${flags}'`);

  const kind = !value
    ? "flag"
    : value.endsWith("...>") || value.endsWith("...]")
      ? "variadic"
      : value.startsWith("<")
        ? "required"
        : "optional";
  const negate = long?.startsWith("no-") ?? false;
  if (negate && value)
    throw new Error(`negated option '${flags}' can't take a value`);
  const name = long ?? short!;
  const display =
    (short ? `-${short}${long ? ", " : ""}` : "    ") +
    (long ? `--${long}` : "") +
    (value ? ` ${value}` : "");
  return {
    display,
    description,
    short,
    long,
    key: camel(negate ? name.slice(3) : name),
    kind,
    negate,
    config,
  };
}

function format(value: unknown): string {
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

function details(config: OptionConfig): string {
  const parts: string[] = [];
  if (config.choices) parts.push(`choices: ${config.choices.join(", ")}`);
  if ("default" in config && config.default !== undefined)
    parts.push(
      `default: ${Array.isArray(config.default) ? config.default.map(format).join(" ") : format(config.default)}`,
    );
  if (config.env) parts.push(`env: ${config.env}`);
  return parts.length ? `(${parts.join(", ")})` : "";
}

function table(title: string, rows: [string, string][], style: Colors): string {
  if (!rows.length) return "";
  const width = Math.max(...rows.map(([term]) => term.length));
  const indent = " ".repeat(width + 4);
  const body = rows
    .map(([term, text]) =>
      text
        ? `  ${style.cyan(term)}${" ".repeat(width - term.length)}  ${text.replaceAll("\n", `\n${indent}`)}`
        : `  ${style.cyan(term)}`,
    )
    .join("\n");
  return `${style.bold(`${title}:`)}\n${body}\n`;
}

// ---- Command --------------------------------------------------------------------------------

/** Creates a command; `name` is shown in help and errors */
export function command(name: string): Command {
  return new Command(name);
}

export class Command<
  A extends unknown[] = [],
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- no options yet: each option() adds its key to this type
  O = {},
> {
  #name: string;
  #description = "";
  #usage?: string;
  #version?: { value: string; def: OptionDef };
  #helpText = { before: "", after: "" };
  #options: OptionDef[] = [];
  #arguments: ArgumentDef[] = [];
  // Subcommands and parents have their own argument and option types, and
  // their actions take different parameters, so only `any` fits them all.
  /* eslint-disable @typescript-eslint/no-explicit-any */
  #commands: Command<any, any>[] = [];
  #parent?: Command<any, any>;
  #action?: (...params: any[]) => unknown;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  #parsed?: ParseResult<A, O>;
  #settings: Settings;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the parent has its own types, see #commands
  constructor(name: string, parent?: Command<any, any>) {
    this.#name = name;
    this.#parent = parent;
    this.#settings = parent
      ? parent.#settings
      : {
          exitOverride: false,
          writeOut: (text) => process.stdout.write(text),
          writeErr: (text) => process.stderr.write(text),
          style: createColors({ level: false }),
        };
  }

  /** Sets the description shown in help */
  description(text: string): this {
    this.#description = text;
    return this;
  }

  /** Replaces the generated usage (what follows the command name on the `Usage:` line) */
  usage(text: string): this {
    this.#usage = text;
    return this;
  }

  /** Adds a flag that prints `version` and exits */
  version(
    version: string,
    flags = "-v, --version",
    description = "print the version",
  ): this {
    const def = parseFlags(flags, description, {});
    this.#checkConflicts(def);
    this.#version = { value: version, def };
    return this;
  }

  /** Adds text to the help, before or after the generated part */
  addHelpText(position: "before" | "after", text: string): this {
    this.#helpText[position] = text.endsWith("\n") ? text : `${text}\n`;
    return this;
  }

  /**
   * Adds an option:
   *
   * - `-d, --debug`: a boolean flag, `false` unless given
   * - `--no-color`: a negated flag, `color` is `true` unless `--no-color` is given
   * - `-p, --port <port>`: takes a value (`-p 80`, `-p80`, `--port 80`, `--port=80`)
   * - `--log [file]`: takes an optional value, `true` when given without one
   * - `--tag <tags...>`: takes one or more values, collected into an array
   */
  option<
    const F extends string,
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- no settings given
    const C extends OptionConfig = {},
  >(
    flags: F,
    description = "",
    // `& OptionConfig` gives inline `parse` functions their parameter type
    config?: C & OptionConfig,
  ): Command<A, Simplify<O & OptionRecord<OptionKey<F>, OptionValue<F, C>>>> {
    const def = parseFlags(flags, description, config ?? {});
    this.#checkConflicts(def);
    this.#options.push(def);
    // the same object; only its type gains the new option or argument
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return this as any;
  }

  /** Adds a positional argument: `<name>` (required), `[name]` (optional), `<name...>` or `[name...]` (the rest) */
  argument<
    const S extends string,
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- no settings given
    const C extends ArgumentConfig = {},
  >(
    spec: S,
    description = "",
    config?: C & ArgumentConfig,
  ): Command<[...A, ArgumentValue<S, C>], O> {
    const match = /^([<[])([^.>\]]+)(\.\.\.)?[>\]]$/.exec(spec);
    if (!match)
      throw new Error(
        `invalid argument '${spec}', use <name>, [name] or <name...>`,
      );
    const last = this.#arguments.at(-1);
    if (last?.variadic)
      throw new Error(
        `argument '${spec}' can't follow variadic '${last.spec}'`,
      );
    const required = match[1] === "<";
    if (required && last && !last.required)
      throw new Error(
        `required argument '${spec}' can't follow optional '${last.spec}'`,
      );
    this.#arguments.push({
      name: match[2]!,
      spec,
      description,
      required,
      variadic: !!match[3],
      config: config ?? {},
    });
    // the same object; only its type gains the new option or argument
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return this as any;
  }

  /** Adds a subcommand and returns it */
  command(name: string, description = ""): Command {
    if (this.#commands.some((c) => c.#name === name))
      throw new Error(`command '${name}' is already defined`);
    const sub = new Command(name, this).description(description);
    this.#commands.push(sub);
    return sub;
  }

  /** Runs `fn` with the arguments, the options and the command, after a successful parse */
  action(fn: (...params: [...A, O, Command<A, O>]) => unknown): this {
    this.#action = fn;
    return this;
  }

  /** Throws `CommandExit` instead of exiting the process (for tests) */
  exitOverride(): this {
    this.#settings.exitOverride = true;
    return this;
  }

  /** Redirects help, version and error output */
  configureOutput(output: OutputConfig): this {
    if (output.writeOut) this.#settings.writeOut = output.writeOut;
    if (output.writeErr) this.#settings.writeErr = output.writeErr;
    if (output.colors !== undefined) {
      this.#settings.style = createColors({
        level: output.colors === "auto" ? undefined : output.colors,
      });
    }
    return this;
  }

  /**
   * Parses `argv` (default: the process's arguments, without `bun` and the script), runs
   * the action of the command it selects, and returns this command's arguments and options.
   * Prints help or the version and exits for `--help` and `--version`; prints an error and
   * exits with code 2 for invalid arguments.
   *
   * Use `parseAsync` to wait for async actions.
   */
  parse(argv: readonly string[] = Bun.argv.slice(2)): ParseResult<A, O> {
    return this.#dispatch([...argv]).result;
  }

  /** `parse`, waiting for the action to finish */
  async parseAsync(
    argv: readonly string[] = Bun.argv.slice(2),
  ): Promise<ParseResult<A, O>> {
    const { result, pending } = this.#dispatch([...argv]);
    await pending;
    return result;
  }

  /** The options from the last parse */
  opts(): O {
    return this.#parsed?.options ?? ({} as O);
  }

  /** The options from the last parse, merged with those of the parent commands */
  optsWithGlobals(): Record<string, unknown> {
    return {
      ...(this.#parent ? this.#parent.optsWithGlobals() : {}),
      ...this.opts(),
    };
  }

  /** The generated help */
  helpInformation(): string {
    const style = this.#settings.style;
    const args = this.#arguments.some((a) => a.description)
      ? table(
          "Arguments",
          this.#arguments.map((a) => [
            a.name,
            [a.description, details(a.config)].filter(Boolean).join(" "),
          ]),
          style,
        )
      : "";
    const options = table(
      "Options",
      this.#builtins().map((o) => [
        o.display,
        [o.description, details(o.config)].filter(Boolean).join(" "),
      ]),
      style,
    );
    const commands = this.#commands.length
      ? table(
          "Commands",
          [
            ...this.#commands.map((c): [string, string] => [
              [c.#name, ...c.#usageParts()].join(" "),
              c.#description,
            ]),
            ["help [command]", "print help for a command"],
          ],
          style,
        )
      : "";
    return [
      this.#helpText.before,
      `${style.bold("Usage:")} ${this.#fullName()} ${this.#usage ?? this.#usageParts().join(" ")}\n`,
      this.#description && `${this.#description}\n`,
      args,
      options,
      commands,
      this.#helpText.after,
    ]
      .filter(Boolean)
      .join("\n");
  }

  /**
   * Reports an error the way invalid arguments are reported, and exits with code 2:
   * for checks that can only happen after parsing (a file that doesn't exist, a name that isn't known)
   */
  error(message: string): never {
    this.#fail(message);
  }

  /** Prints the help */
  outputHelp(): void {
    this.#settings.writeOut(this.helpInformation());
  }

  // ---- internals ----

  #fullName(): string {
    return this.#parent
      ? `${this.#parent.#fullName()} ${this.#name}`
      : this.#name;
  }

  #usageParts(): string[] {
    return [
      "[options]",
      ...(this.#commands.length ? ["[command]"] : []),
      ...this.#arguments.map((a) => a.spec),
    ];
  }

  #helpDef(): OptionDef {
    // `-h` stays free for an option like `-h, --host`
    const version = this.#version;
    const taken =
      this.#options.some((o) => o.short === "h") || version?.def.short === "h";
    return parseFlags(taken ? "--help" : "-h, --help", "print this help", {});
  }

  /** Options in help order: the command's own, then version and help */
  #builtins(): OptionDef[] {
    return [
      ...this.#options,
      ...(this.#version ? [this.#version.def] : []),
      this.#helpDef(),
    ];
  }

  #checkConflicts(def: OptionDef) {
    for (const other of [
      ...this.#options,
      ...(this.#version ? [this.#version.def] : []),
    ]) {
      if (
        (def.short && def.short === other.short) ||
        (def.long && def.long === other.long)
      )
        throw new Error(
          `option '${def.display.trim()}' conflicts with '${other.display.trim()}'`,
        );
    }
  }

  #exit(exitCode: number, code: CommandExit["code"], message: string): never {
    if (this.#settings.exitOverride)
      throw new CommandExit(exitCode, code, message);
    process.exit(exitCode);
  }

  #fail(message: string): never {
    this.#settings.writeErr(
      `${this.#settings.style.bold.red("error:")} ${message}\nRun '${this.#fullName()} --help' for usage.\n`,
    );
    this.#exit(2, "error", message);
  }

  #help(): never {
    this.outputHelp();
    this.#exit(0, "help", "help");
  }

  #convert(raw: string, config: ArgumentConfig, what: string): unknown {
    if (config.choices && !config.choices.includes(raw))
      this.#fail(
        `invalid value '${raw}' for ${what} (choose from ${config.choices.join(", ")})`,
      );
    if (!config.parse) return raw;
    try {
      return config.parse(raw);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.#fail(
        `invalid value '${raw}' for ${what}${reason ? `: ${reason}` : ""}`,
      );
    }
  }

  #dispatch(tokens: string[]): {
    result: ParseResult<A, O>;
    pending?: unknown;
  } {
    const help = this.#helpDef();
    const values: Record<string, unknown> = {};
    const given = new Set<string>();
    const positionals: string[] = [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a subcommand has its own types, see #commands
    let sub: { command: Command<any, any>; rest: string[] } | undefined;

    const find = (
      match: (o: OptionDef) => boolean,
      flag: string,
    ): OptionDef => {
      if (match(help)) this.#help();
      if (this.#version && match(this.#version.def)) {
        this.#settings.writeOut(`${this.#version.value}\n`);
        this.#exit(0, "version", this.#version.value);
      }
      const def = this.#options.find(match);
      if (!def) this.#fail(`unknown option '${flag}'`);
      return def;
    };

    let i = 0;
    /** Stores `def`'s value; `inline` is a value attached to the flag (`--port=80`, `-p80`) */
    const take = (def: OptionDef, flag: string, inline: string | undefined) => {
      const what = `option '${def.display.trim()}'`;
      if (def.kind === "flag") {
        if (inline !== undefined)
          this.#fail(`option '${flag}' doesn't take a value`);
        values[def.key] = !def.negate;
      } else if (def.kind === "required") {
        const raw = inline ?? tokens[i++];
        if (raw === undefined) this.#fail(`${what} needs a value`);
        values[def.key] = this.#convert(raw, def.config, what);
      } else if (def.kind === "optional") {
        const next = tokens[i];
        const raw =
          inline ??
          (next !== undefined && !next.startsWith("-")
            ? tokens[i++]
            : undefined);
        values[def.key] =
          raw === undefined ? true : this.#convert(raw, def.config, what);
      } else {
        const raws = inline === undefined ? [] : [inline];
        while (i < tokens.length && !tokens[i]!.startsWith("-"))
          raws.push(tokens[i++]!);
        if (!raws.length) this.#fail(`${what} needs at least one value`);
        const previous = given.has(def.key)
          ? (values[def.key] as unknown[])
          : [];
        values[def.key] = [
          ...previous,
          ...raws.map((raw) => this.#convert(raw, def.config, what)),
        ];
      }
      given.add(def.key);
    };

    while (i < tokens.length) {
      const token = tokens[i++]!;
      if (token === "--") {
        positionals.push(...tokens.slice(i));
        break;
      }
      if (token.startsWith("--")) {
        const eq = token.indexOf("=");
        const name = eq < 0 ? token.slice(2) : token.slice(2, eq);
        const flag = `--${name}`;
        take(
          find((o) => o.long === name, flag),
          flag,
          eq < 0 ? undefined : token.slice(eq + 1),
        );
      } else if (token.startsWith("-") && token.length > 1) {
        // a cluster of short flags: `-abc`, where the last one may take a value: `-dp80`
        for (let j = 1; j < token.length; j++) {
          const flag = `-${token[j]}`;
          const def = find((o) => o.short === token[j], flag);
          if (def.kind !== "flag") {
            take(def, flag, token.slice(j + 1) || undefined);
            break;
          }
          take(def, flag, undefined);
        }
      } else if (this.#commands.length && positionals.length === 0) {
        const found = this.#commands.find((c) => c.#name === token);
        if (found) {
          sub = { command: found, rest: tokens.slice(i) };
          break;
        }
        if (token === "help") {
          const name = tokens[i];
          if (name === undefined) this.#help();
          const target = this.#commands.find((c) => c.#name === name);
          if (!target) this.#fail(`unknown command '${name}'`);
          target.#help();
        }
        if (!this.#arguments.length) this.#fail(`unknown command '${token}'`);
        positionals.push(token);
      } else {
        positionals.push(token);
      }
    }

    // environment variables, then defaults
    for (const def of this.#options) {
      const name = def.config.env;
      const raw = name && !given.has(def.key) ? Bun.env[name] : undefined;
      if (!raw) continue;
      if (def.kind === "flag") {
        values[def.key] = !/^(0|false|no|off)$/i.test(raw) !== def.negate;
      } else {
        const value = this.#convert(
          raw,
          def.config,
          `environment variable ${name}`,
        );
        values[def.key] = def.kind === "variadic" ? [value] : value;
      }
      given.add(def.key);
    }
    for (const def of this.#options) {
      if (def.key in values) continue;
      if ("default" in def.config) values[def.key] = def.config.default;
      else if (def.kind === "flag")
        // `--no-color` alone defaults to true; with a `--color` flag too, to false
        values[def.key] = this.#options.every(
          (o) => o.key !== def.key || o.negate,
        );
    }
    for (const def of this.#options) {
      if (def.config.required && values[def.key] === undefined)
        this.#fail(`required option '${def.display.trim()}' not specified`);
    }

    const args: unknown[] = [];
    let p = 0;
    for (const def of this.#arguments) {
      const what = `argument '${def.name}'`;
      if (def.variadic) {
        const rest = positionals.slice(p);
        p = positionals.length;
        if (def.required && !rest.length)
          this.#fail(`missing required ${what}`);
        args.push(
          rest.length
            ? rest.map((raw) => this.#convert(raw, def.config, what))
            : "default" in def.config
              ? def.config.default
              : [],
        );
      } else if (p < positionals.length) {
        args.push(this.#convert(positionals[p++]!, def.config, what));
      } else if (def.required) {
        this.#fail(`missing required ${what}`);
      } else {
        args.push(def.config.default);
      }
    }
    if (p < positionals.length) {
      const n = this.#arguments.length;
      this.#fail(
        n
          ? `too many arguments: expected ${n === 1 ? "1 argument" : `at most ${n} arguments`}, got ${positionals.length}`
          : `unexpected argument '${positionals[0]}'`,
      );
    }

    const result = { args, options: values } as unknown as ParseResult<A, O>;
    this.#parsed = result;

    if (sub) {
      const { pending } = sub.command.#dispatch(sub.rest);
      return { result, pending };
    }
    if (this.#action) {
      return { result, pending: this.#action(...args, values, this) };
    }
    if (this.#commands.length) {
      // a command that only groups subcommands, run without one
      this.#settings.writeErr(this.helpInformation());
      this.#exit(2, "help", "missing command");
    }
    return { result };
  }
}
