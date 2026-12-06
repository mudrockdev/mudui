/**
 * Colours and styles for command line output, in the style of chalk, built on
 * Bun's own colour support: `Bun.color` turns any CSS colour into the ANSI
 * codes the terminal understands, and `Bun.stripANSI` removes them again.
 *
 * ```ts
 * import { colors } from "mudui/cli";
 *
 * console.log(colors.green("✓ done"));
 * console.log(colors.bold.red("error:"), "the file doesn't exist");
 * console.log(colors.color("orange").underline("warning"));
 * console.log(colors.bgHex("#1e3a8a").white(" info "));
 * ```
 *
 * Styles nest: `colors.red(`a ${colors.blue("b")} c`)` keeps "c" red.
 *
 * `colors` turns itself off when the output isn't a terminal, and follows
 * `NO_COLOR` and `FORCE_COLOR`. Colours are toned down to what the terminal
 * shows (16, 256 or millions of colours). Use {@link createColors} to choose.
 */
import type { ColorDepth } from "../renderer/screen.js";
import { detectColorDepth } from "../runtime/terminal.js";

/** A style: the code that turns it on, and the code that turns it off */
interface Style {
  open: string;
  close: string;
}

const sgr = (open: number, close: number): Style => ({
  open: `\x1b[${open}m`,
  close: `\x1b[${close}m`,
});

/** Text styles, with the standard SGR codes */
const modifiers = {
  reset: sgr(0, 0),
  bold: sgr(1, 22),
  dim: sgr(2, 22),
  italic: sgr(3, 23),
  underline: sgr(4, 24),
  inverse: sgr(7, 27),
  hidden: sgr(8, 28),
  strikethrough: sgr(9, 29),
  overline: sgr(53, 55),
};

/** The terminal's 16 colours, by name, and their number in the palette */
const paletteColors = {
  black: 0,
  red: 1,
  green: 2,
  yellow: 3,
  blue: 4,
  magenta: 5,
  cyan: 6,
  white: 7,
  gray: 8,
  grey: 8,
  blackBright: 8,
  redBright: 9,
  greenBright: 10,
  yellowBright: 11,
  blueBright: 12,
  magentaBright: 13,
  cyanBright: 14,
  whiteBright: 15,
};

type PaletteColor = keyof typeof paletteColors;
type Background<Name extends string> = `bg${Capitalize<Name>}`;

/** The names of every style and colour that are properties of {@link Colors} */
export type StyleName =
  keyof typeof modifiers | PaletteColor | Background<PaletteColor>;

/** Codes for palette colour `index` (0–15), as text or background colour */
function paletteStyle(index: number, background: boolean): Style {
  // 0–7 are 30–37 (40–47 behind), the bright ones 90–97 (100–107)
  const base = index < 8 ? 30 + index : 90 + index - 8;
  return background ? sgr(base + 10, 49) : sgr(base, 39);
}

const styles = new Map<string, Style>();
for (const [name, style] of Object.entries(modifiers)) styles.set(name, style);
for (const [name, index] of Object.entries(paletteColors)) {
  styles.set(name, paletteStyle(index, false));
  const capitalized = name[0]!.toUpperCase() + name.slice(1);
  styles.set(`bg${capitalized}`, paletteStyle(index, true));
}

/** `Bun.color`'s output format for each depth */
const ansiFormat = {
  "16": "ansi-16",
  "256": "ansi-256",
  truecolor: "ansi-16m",
} as const;

/**
 * Codes for any colour `Bun.color` understands, as text or background colour.
 * Throws when it isn't a colour.
 */
function customStyle(
  input: Bun.ColorInput,
  background: boolean,
  depth: ColorDepth,
): Style {
  if (depth === "none") return { open: "", close: "" };
  const code = Bun.color(input, ansiFormat[depth]);
  if (!code) {
    throw new Error(
      `${JSON.stringify(input)} is not a colour. Use a CSS colour such as "orange", "#ff8800" or "rgb(255, 136, 0)".`,
    );
  }
  if (!background) return { open: code, close: "\x1b[39m" };
  // Bun.color gives text colours; the background codes are 10 higher, or 48 instead of 38
  const open = code.startsWith("\x1b[38;")
    ? code.replace("\x1b[38;", "\x1b[48;")
    : code.replace(/\d+/, (n) => String(Number(n) + 10));
  return { open, close: "\x1b[49m" };
}

/** A colour for {@link Colors.color}: a CSS colour name or value, a number, or `[r, g, b]` */
export type ColorValue = Bun.ColorInput;

/**
 * Styles text when called, and has every style as a property, so styles
 * chain: `colors.bold.underline.red("text")`. See the module description.
 */
export interface Colors extends StyleProperties {
  /** Styles the text. Several arguments are joined with spaces, like `console.log`. */
  (...text: unknown[]): string;
  /** How many colours the output gets: `none`, `16`, `256` or `truecolor` */
  readonly level: ColorDepth;
  /** Whether styles do anything, which is when `level` isn't `none` */
  readonly enabled: boolean;
  /** Text in any CSS colour: `colors.color("orange")`, `colors.color("hsl(30 100% 50%)")` */
  color(value: ColorValue): Colors;
  /** A background in any CSS colour */
  bgColor(value: ColorValue): Colors;
  /** Text in a hex colour: `colors.hex("#ff8800")` */
  hex(value: string): Colors;
  /** A background in a hex colour */
  bgHex(value: string): Colors;
  /** Text in an RGB colour, each part from 0 to 255 */
  rgb(red: number, green: number, blue: number): Colors;
  /** A background in an RGB colour */
  bgRgb(red: number, green: number, blue: number): Colors;
  /** `text` without any styling codes */
  strip(text: string): string;
}

type StyleProperties = { readonly [Name in StyleName]: Colors };

export interface ColorsOptions {
  /**
   * How many colours to use: `none`, `16`, `256` or `truecolor`, or `true`
   * and `false`. Default: what the output can show (see {@link colorLevel}).
   */
  level?: ColorDepth | boolean;
  /** The output to check when `level` isn't given. Default: standard output. */
  stream?: { isTTY?: boolean };
}

/**
 * How many colours an output shows. `Bun.enableANSIColors` decides whether it
 * gets colour at all; the terminal's variables (`COLORTERM`, `TERM`) and
 * `NO_COLOR` and `FORCE_COLOR` decide how many.
 */
export function colorLevel(
  stream: { isTTY?: boolean } = process.stdout,
): ColorDepth {
  const env = process.env;
  const isTerminal = !!stream.isTTY && Bun.enableANSIColors;
  return detectColorDepth(env, isTerminal);
}

/** Creates a {@link Colors} with its own colour level, such as for a `--color` option */
export function createColors(options: ColorsOptions = {}): Colors {
  if (options.level === false) return makeColors("none", []);
  if (options.level === true) {
    // colours were asked for: as many as the terminal shows, and at least 16
    const detected = colorLevel({ isTTY: true });
    return makeColors(detected === "none" ? "16" : detected, []);
  }
  return makeColors(options.level ?? colorLevel(options.stream), []);
}

/** Where each `Colors` function keeps its colour level and chain of styles */
const STATE = Symbol("colors");
interface State {
  level: ColorDepth;
  styles: Style[];
}

type ColorsFunction = Colors & { [STATE]: State };

/** The properties every `Colors` function inherits */
const prototype: object = Object.create(Function.prototype);

for (const [name, style] of styles) {
  Object.defineProperty(prototype, name, {
    get(this: ColorsFunction) {
      const { level, styles } = this[STATE];
      return makeColors(level, [...styles, style]);
    },
  });
}

const methods = {
  color(this: ColorsFunction, value: ColorValue) {
    return withStyle(this, (level) => customStyle(value, false, level));
  },
  bgColor(this: ColorsFunction, value: ColorValue) {
    return withStyle(this, (level) => customStyle(value, true, level));
  },
  hex(this: ColorsFunction, value: string) {
    return withStyle(this, (level) => customStyle(value, false, level));
  },
  bgHex(this: ColorsFunction, value: string) {
    return withStyle(this, (level) => customStyle(value, true, level));
  },
  rgb(this: ColorsFunction, red: number, green: number, blue: number) {
    return withStyle(this, (level) =>
      customStyle([red, green, blue], false, level),
    );
  },
  bgRgb(this: ColorsFunction, red: number, green: number, blue: number) {
    return withStyle(this, (level) =>
      customStyle([red, green, blue], true, level),
    );
  },
  strip(text: string) {
    return Bun.stripANSI(text);
  },
};
for (const [name, method] of Object.entries(methods)) {
  Object.defineProperty(prototype, name, { value: method });
}
for (const name of ["level", "enabled"] as const) {
  Object.defineProperty(prototype, name, {
    get(this: ColorsFunction) {
      const { level } = this[STATE];
      return name === "level" ? level : level !== "none";
    },
  });
}

function withStyle(
  colors: ColorsFunction,
  style: (level: ColorDepth) => Style,
): Colors {
  const { level, styles } = colors[STATE];
  return makeColors(level, [...styles, style(level)]);
}

function makeColors(level: ColorDepth, chain: Style[]): Colors {
  const colors = ((...text: unknown[]) =>
    applyStyles(level, chain, text.join(" "))) as ColorsFunction;
  Object.setPrototypeOf(colors, prototype);
  colors[STATE] = { level, styles: chain };
  return colors;
}

function applyStyles(level: ColorDepth, chain: Style[], text: string): string {
  if (level === "none" || chain.length === 0 || text === "") return text;
  let open = "";
  let close = "";
  for (const style of chain) {
    open += style.open;
    close = style.close + close;
  }
  // Text styled inside this text turns its style off at its end; turn ours
  // back on there, so the rest of this text keeps its style
  for (const style of chain) {
    if (style.close && text.includes(style.close)) {
      text = text.replaceAll(style.close, style.close + style.open);
    }
  }
  // Styles end before a line break and start again after it, so that
  // output split into lines (or a pager) keeps them per line
  if (text.includes("\n")) {
    text = text.replace(/\r?\n/g, (lineBreak) => close + lineBreak + open);
  }
  return open + text + close;
}

/**
 * Styles for standard output, which turn themselves off when it isn't a
 * terminal. See the module description.
 */
export const colors: Colors = createColors();
