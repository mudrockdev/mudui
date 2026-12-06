import { describe, expect, test } from "bun:test";
import { command, createColors } from "../src/lib/cli/index.ts";
import { detectColorDepth } from "../src/lib/runtime/terminal.ts";

const c16 = createColors({ level: "16" });
const c256 = createColors({ level: "256" });
const truecolor = createColors({ level: "truecolor" });
const none = createColors({ level: false });

/** Makes escape codes readable in test failures */
const show = (text: string) => text.replaceAll("\x1b", "\\e");

describe("colors", () => {
  test("styles and palette colours", () => {
    expect(show(c16.red("x"))).toBe("\\e[31mx\\e[39m");
    expect(show(c16.bold("x"))).toBe("\\e[1mx\\e[22m");
    expect(show(c16.bgBlue("x"))).toBe("\\e[44mx\\e[49m");
    expect(show(c16.redBright("x"))).toBe("\\e[91mx\\e[39m");
    expect(show(c16.bgGrey("x"))).toBe("\\e[100mx\\e[49m");
  });

  test("styles chain", () => {
    expect(show(c16.bold.underline.green("ok"))).toBe(
      "\\e[1m\\e[4m\\e[32mok\\e[39m\\e[24m\\e[22m",
    );
  });

  test("arguments are joined with spaces, like console.log", () => {
    expect(none("a", 1, true)).toBe("a 1 true");
    expect(c16.red()).toBe("");
  });

  test("nested styles keep the outer one going", () => {
    const text = c16.red(`a ${c16.blue("b")} c`);
    expect(show(text)).toBe("\\e[31ma \\e[34mb\\e[39m\\e[31m c\\e[39m");
  });

  test("styles end and start again around line breaks", () => {
    expect(show(c16.red("a\nb"))).toBe("\\e[31ma\\e[39m\n\\e[31mb\\e[39m");
  });

  test("CSS colours are toned down to the colour level", () => {
    expect(show(truecolor.hex("#ff8800")("x"))).toBe(
      "\\e[38;2;255;136;0mx\\e[39m",
    );
    expect(show(c256.color("orange")("x"))).toStartWith("\\e[38;5;");
    expect(show(c16.rgb(255, 0, 0)("x"))).toBe("\\e[91mx\\e[39m");
  });

  test("CSS backgrounds", () => {
    expect(show(truecolor.bgRgb(0, 0, 255)("x"))).toBe(
      "\\e[48;2;0;0;255mx\\e[49m",
    );
    expect(show(c16.bgColor("red")("x"))).toBe("\\e[101mx\\e[49m");
  });

  test("a bad colour is explained", () => {
    expect(() => truecolor.color("not a colour")).toThrow("is not a colour");
  });

  test("without colour, text is left alone", () => {
    expect(none.bold.red.bgHex("#000")("plain")).toBe("plain");
    expect(none.enabled).toBe(false);
    expect(truecolor.level).toBe("truecolor");
  });

  test("strip removes the codes", () => {
    expect(c16.strip(c16.bold.red("hi"))).toBe("hi");
  });
});

describe("colour level", () => {
  test("output that isn't a terminal gets none, unless forced", () => {
    expect(detectColorDepth({}, false)).toBe("none");
    expect(detectColorDepth({ FORCE_COLOR: "1" }, false)).toBe("16");
    expect(detectColorDepth({ FORCE_COLOR: "3" }, false)).toBe("truecolor");
  });

  test("FORCE_COLOR is a minimum, NO_COLOR and FORCE_COLOR=0 turn colour off", () => {
    expect(
      detectColorDepth({ FORCE_COLOR: "1", COLORTERM: "truecolor" }, true),
    ).toBe("truecolor");
    expect(
      detectColorDepth({ NO_COLOR: "1", COLORTERM: "truecolor" }, true),
    ).toBe("none");
    expect(detectColorDepth({ FORCE_COLOR: "0" }, true)).toBe("none");
    expect(detectColorDepth({ TERM: "xterm-256color" }, true)).toBe("256");
  });
});

describe("coloured help", () => {
  test("is off unless asked for", () => {
    const help = command("app")
      .option("-d, --debug", "debug")
      .helpInformation();
    expect(help).not.toContain("\x1b[");
  });

  test("colours headings, flags and errors when asked", () => {
    const errors: string[] = [];
    const cmd = command("app")
      .option("-d, --debug", "debug")
      .exitOverride()
      .configureOutput({ colors: true, writeErr: (text) => errors.push(text) });
    const help = cmd.helpInformation();
    expect(help).toContain("\x1b[1mOptions:\x1b[22m");
    expect(help).toContain("\x1b[36m-d, --debug\x1b[39m");
    expect(() => cmd.parse(["--nope"])).toThrow();
    expect(errors.join("")).toStartWith("\x1b[1m\x1b[31merror:");
  });
});
