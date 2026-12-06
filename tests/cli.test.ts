import { describe, expect, expectTypeOf, test } from "bun:test";
import { Command, CommandExit, command } from "../src/lib/cli/index.ts";

/** A command that throws instead of exiting, with its output captured */
function testCommand(name = "app") {
  const out: string[] = [];
  const err: string[] = [];
  const cmd = command(name)
    .exitOverride()
    .configureOutput({
      writeOut: (s) => out.push(s),
      writeErr: (s) => err.push(s),
    });
  return { cmd, out, err };
}

/** Runs `fn`, which must exit, and returns the exit */
function exit(fn: () => unknown): CommandExit {
  try {
    fn();
  } catch (error) {
    if (error instanceof CommandExit) return error;
    throw error;
  }
  throw new Error("expected an exit");
}

describe("options", () => {
  test("flags, values and defaults", () => {
    const { cmd } = testCommand();
    const program = cmd
      .option("-d, --debug", "debug logs")
      .option("-p, --port <port>", "port", { default: 4318, parse: Number })
      .option("--host <host>", "host")
      .option("--dry-run")
      .option("--no-color");

    const none = program.parse([]);
    expect(none.options).toEqual({
      debug: false,
      port: 4318,
      dryRun: false,
      color: true,
    });
    expectTypeOf(none.options).toEqualTypeOf<{
      debug: boolean;
      port: number;
      host?: string;
      dryRun: boolean;
      color: boolean;
    }>();

    expect(
      program.parse([
        "-d",
        "--port",
        "80",
        "--host=::1",
        "--dry-run",
        "--no-color",
      ]).options,
    ).toEqual({
      debug: true,
      port: 80,
      host: "::1",
      dryRun: true,
      color: false,
    });
    expect(program.parse(["--port=81"]).options.port).toBe(81);
  });

  test("short flag clusters", () => {
    const { cmd } = testCommand();
    const program = cmd.option("-a").option("-b").option("-p, --port <port>");
    expect(program.parse(["-ab"]).options).toEqual({ a: true, b: true });
    expect(program.parse(["-ap80"]).options).toEqual({
      a: true,
      b: false,
      port: "80",
    });
    expect(program.parse(["-p", "-1"]).options.port).toBe("-1");
  });

  test("optional values", () => {
    const { cmd } = testCommand();
    const program = cmd.option("--log [file]").argument("[x]");
    expectTypeOf(program.parse([]).options.log).toEqualTypeOf<
      string | true | undefined
    >();
    expect(program.parse([]).options.log).toBeUndefined();
    expect(program.parse(["--log"]).options.log).toBe(true);
    expect(program.parse(["--log", "a.log"]).options.log).toBe("a.log");
    expect(program.parse(["--log=b.log", "x"]).options.log).toBe("b.log");
  });

  test("variadic values", () => {
    const { cmd } = testCommand();
    const program = cmd.option("-t, --tag <tags...>").option("-d");
    expectTypeOf(program.parse([]).options.tag).toEqualTypeOf<
      string[] | undefined
    >();
    expect(program.parse(["-t", "a", "b", "-d", "--tag", "c"]).options).toEqual(
      {
        tag: ["a", "b", "c"],
        d: true,
      },
    );
  });

  test("choices", () => {
    const { cmd, err } = testCommand();
    const program = cmd.option("-l, --level <level>", "log level", {
      choices: ["debug", "info"],
      default: "info",
    });
    expectTypeOf(program.parse([]).options.level).toEqualTypeOf<
      "debug" | "info"
    >();
    expect(program.parse(["-l", "debug"]).options.level).toBe("debug");
    expect(exit(() => program.parse(["-l", "loud"])).exitCode).toBe(2);
    expect(err.join("")).toContain(
      "invalid value 'loud' for option '-l, --level <level>' (choose from debug, info)",
    );
  });

  test("parse errors are reported", () => {
    const { cmd, err } = testCommand();
    const program = cmd.option("-n <n>", "", {
      parse: (v) => {
        const n = Number(v);
        if (!Number.isInteger(n)) throw new Error("not an integer");
        return n;
      },
    });
    expectTypeOf(program.parse([]).options.n).toEqualTypeOf<
      number | undefined
    >();
    expect(exit(() => program.parse(["-n", "x"])).code).toBe("error");
    expect(err.join("")).toBe(
      "error: invalid value 'x' for option '-n <n>': not an integer\nRun 'app --help' for usage.\n",
    );
  });

  test("environment variables", () => {
    const { cmd } = testCommand();
    const program = cmd
      .option("-p, --port <port>", "", {
        env: "MUDUI_TEST_PORT",
        parse: Number,
        default: 1,
      })
      .option("--no-color", "", { env: "MUDUI_TEST_NO_COLOR" });
    try {
      Bun.env.MUDUI_TEST_PORT = "99";
      Bun.env.MUDUI_TEST_NO_COLOR = "1";
      expect(program.parse([]).options).toEqual({ port: 99, color: false });
      expect(program.parse(["-p", "5", "--no-color"]).options).toEqual({
        port: 5,
        color: false,
      });
      Bun.env.MUDUI_TEST_NO_COLOR = "0";
      expect(program.parse([]).options.color).toBe(true);
    } finally {
      delete Bun.env.MUDUI_TEST_PORT;
      delete Bun.env.MUDUI_TEST_NO_COLOR;
    }
    expect(program.parse([]).options).toEqual({ port: 1, color: true });
  });

  test("required options", () => {
    const { cmd, err } = testCommand();
    const program = cmd.option("--token <token>", "", { required: true });
    expectTypeOf(
      program.parse(["--token", "x"]).options.token,
    ).toEqualTypeOf<string>();
    exit(() => program.parse([]));
    expect(err.join("")).toContain(
      "required option '--token <token>' not specified",
    );
  });

  test("errors", () => {
    const { cmd, err } = testCommand();
    const program = cmd.option("-p, --port <port>").option("-d");
    for (const [argv, message] of [
      [["--nope"], "unknown option '--nope'"],
      [["-dx"], "unknown option '-x'"],
      [["--port"], "option '-p, --port <port>' needs a value"],
      [["-d=1"], "unknown option '-='"],
      [["file"], "unexpected argument 'file'"],
    ] as const) {
      err.length = 0;
      const e = exit(() => program.parse(argv));
      expect(e.exitCode).toBe(2);
      expect(e.message).toBe(message);
      expect(err.join("")).toBe(
        `error: ${message}\nRun 'app --help' for usage.\n`,
      );
    }
    expect(exit(() => cmd.option("--d").parse(["--d=1"])).message).toBe(
      "option '--d' doesn't take a value",
    );
  });

  test("error() reports like invalid arguments", () => {
    const { cmd, err } = testCommand();
    expect(exit(() => cmd.error("no such list 'x'"))).toMatchObject({
      exitCode: 2,
      code: "error",
    });
    expect(err.join("")).toBe(
      "error: no such list 'x'\nRun 'app --help' for usage.\n",
    );
  });

  test("conflicting definitions throw", () => {
    expect(() =>
      command("x").option("-p, --port <p>").option("-p, --path <p>"),
    ).toThrow("conflicts");
    expect(() => command("x").version("1").option("-v, --verbose")).toThrow(
      "conflicts",
    );
    expect(() => command("x").option("port")).toThrow("invalid option flags");
    expect(() => command("x").option("--no-x <v>")).toThrow(
      "can't take a value",
    );
  });
});

describe("arguments", () => {
  test("required, optional and variadic", () => {
    const { cmd, err } = testCommand();
    const program = cmd
      .argument("<source>")
      .argument("[dest]")
      .argument("[rest...]");
    const result = program.parse(["a"]);
    expectTypeOf(result.args).toEqualTypeOf<
      [string, string | undefined, string[]]
    >();
    expect(result.args).toEqual(["a", undefined, []]);
    expect(program.parse(["a", "b", "c", "d"]).args).toEqual([
      "a",
      "b",
      ["c", "d"],
    ]);
    expect(program.parse(["a", "--", "-b"]).args).toEqual(["a", "-b", []]);
    expect(program.parse(["-"]).args).toEqual(["-", undefined, []]);

    exit(() => program.parse([]));
    expect(err.join("")).toContain("missing required argument 'source'");
  });

  test("defaults, parse and too many", () => {
    const { cmd, err } = testCommand();
    const program = cmd.argument("[count]", "how many", {
      default: 1,
      parse: Number,
    });
    expectTypeOf(program.parse([]).args).toEqualTypeOf<[number]>();
    expect(program.parse([]).args).toEqual([1]);
    expect(program.parse(["3"]).args).toEqual([3]);
    exit(() => program.parse(["1", "2"]));
    expect(err.join("")).toContain(
      "too many arguments: expected 1 argument, got 2",
    );
  });

  test("invalid definitions throw", () => {
    expect(() => command("x").argument("file")).toThrow("invalid argument");
    expect(() => command("x").argument("<a...>").argument("<b>")).toThrow(
      "variadic",
    );
    expect(() => command("x").argument("[a]").argument("<b>")).toThrow(
      "optional",
    );
  });
});

describe("help and version", () => {
  const program = () => {
    const t = testCommand("tool");
    const cmd = t.cmd
      .description("Does things")
      .version("1.2.3")
      .argument("[file]", "file to open")
      .option("-p, --port <port>", "port", { default: 4318, env: "PORT" })
      .option("--host <host>", "address to listen on")
      .addHelpText("after", "Keys:\n  q  quit");
    return { ...t, cmd };
  };

  test("--help", () => {
    const { cmd, out } = program();
    for (const flag of ["--help", "-h"]) {
      out.length = 0;
      const e = exit(() => cmd.parse(["--port", "1", flag, "--bogus"]));
      expect(e).toMatchObject({ exitCode: 0, code: "help" });
      expect(out.join("")).toBe(`Usage: tool [options] [file]

Does things

Arguments:
  file  file to open

Options:
  -p, --port <port>  port (default: 4318, env: PORT)
      --host <host>  address to listen on
  -v, --version      print the version
  -h, --help         print this help

Keys:
  q  quit
`);
    }
  });

  test("--version", () => {
    const { cmd, out } = program();
    expect(exit(() => cmd.parse(["-v"]))).toMatchObject({
      exitCode: 0,
      code: "version",
    });
    expect(out.join("")).toBe("1.2.3\n");
  });

  test("-h is left for options that want it", () => {
    const cmd = command("x").option("-h, --host <host>");
    expect(cmd.helpInformation()).toContain(
      "    --help         print this help",
    );
  });
});

describe("subcommands", () => {
  function program() {
    const t = testCommand("db");
    const calls: unknown[][] = [];
    t.cmd.version("1.0.0").option("-d, --debug", "debug logs");
    const query = t.cmd
      .command("query", "run a query")
      .argument("<sql>", "the query")
      .option("-f, --format <format>", "output format", {
        choices: ["json", "table"],
      })
      .action((sql, options, cmd) => {
        expectTypeOf(sql).toEqualTypeOf<string>();
        expectTypeOf(options).toEqualTypeOf<{ format?: "json" | "table" }>();
        expectTypeOf(cmd).toEqualTypeOf<
          Command<[string], { format?: "json" | "table" }>
        >();
        calls.push(["query", sql, options, cmd.optsWithGlobals()]);
      });
    t.cmd.command("migrate").action(async () => {
      await Bun.sleep(1);
      calls.push(["migrate"]);
    });
    return { ...t, calls, query };
  }

  test("run the matching action, with global options", () => {
    const { cmd, calls } = program();
    const result = cmd.parse(["-d", "query", "select 1", "-f", "json"]);
    expect(result.options).toEqual({ debug: true });
    expect(calls).toEqual([
      [
        "query",
        "select 1",
        { format: "json" },
        { debug: true, format: "json" },
      ],
    ]);
  });

  test("parseAsync waits for the action", async () => {
    const { cmd, calls } = program();
    await cmd.parseAsync(["migrate"]);
    expect(calls).toEqual([["migrate"]]);
  });

  test("help for commands", () => {
    const { cmd, out, query } = program();
    expect(cmd.helpInformation()).toBe(`Usage: db [options] [command]

Options:
  -d, --debug    debug logs
  -v, --version  print the version
  -h, --help     print this help

Commands:
  query [options] <sql>  run a query
  migrate [options]
  help [command]         print help for a command
`);
    const sub = query.helpInformation();
    expect(sub).toStartWith("Usage: db query [options] <sql>\n\nrun a query\n");
    expect(sub).toContain(
      "  -f, --format <format>  output format (choices: json, table)\n",
    );

    exit(() => cmd.parse(["help", "query"]));
    expect(out.join("")).toBe(sub);
    out.length = 0;
    exit(() => cmd.parse(["query", "--help"]));
    expect(out.join("")).toBe(sub);
  });

  test("unknown or missing commands", () => {
    const { cmd, err } = program();
    expect(exit(() => cmd.parse(["nope"])).message).toBe(
      "unknown command 'nope'",
    );
    expect(exit(() => cmd.parse(["help", "nope"])).message).toBe(
      "unknown command 'nope'",
    );
    err.length = 0;
    expect(exit(() => cmd.parse([]))).toMatchObject({
      exitCode: 2,
      code: "help",
    });
    expect(err.join("")).toStartWith("Usage: db [options] [command]");
    expect(exit(() => cmd.parse(["query", "x", "--debug"])).message).toBe(
      "unknown option '--debug'",
    );
  });
});
