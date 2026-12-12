import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { compile } from "@inlang/paraglide-js";
import { rm } from "fs/promises";
import { join } from "path";
import {
  connectParaglide,
  findLocale,
  terminalLocales,
  type ParaglideRuntime,
} from "../src/lib/i18n/index.ts";
import { renderTest } from "../src/lib/testing/index.ts";
import I18nApp from "./fixtures/I18nApp.svelte";

describe("terminalLocales", () => {
  test("converts the POSIX locale to a language tag", () => {
    expect(terminalLocales({ LANG: "tr_TR.UTF-8" })).toEqual(["tr-TR"]);
    expect(terminalLocales({ LANG: "de" })).toEqual(["de"]);
    expect(terminalLocales({ LANG: "sr_RS@latin" })).toEqual(["sr-RS"]);
  });

  test("LC_ALL wins over LC_MESSAGES, which wins over LANG", () => {
    const env = { LC_ALL: "fr_FR", LC_MESSAGES: "de_DE", LANG: "tr_TR" };
    expect(terminalLocales(env)).toEqual(["fr-FR"]);
    expect(terminalLocales({ ...env, LC_ALL: "" })).toEqual(["de-DE"]);
  });

  test("LANGUAGE lists preferred languages before the locale", () => {
    const env = { LANGUAGE: "pt_BR:en", LANG: "tr_TR.UTF-8" };
    expect(terminalLocales(env)).toEqual(["pt-BR", "en", "tr-TR"]);
    // duplicates are dropped
    expect(terminalLocales({ LANGUAGE: "tr_TR", LANG: "tr_TR.UTF-8" })).toEqual(
      ["tr-TR"],
    );
  });

  test("the C locale means no translation, even with LANGUAGE set", () => {
    expect(terminalLocales({ LANG: "C" })).toEqual([]);
    expect(terminalLocales({ LANG: "C.UTF-8", LANGUAGE: "tr" })).toEqual([]);
    expect(terminalLocales({ LC_ALL: "POSIX", LANG: "tr_TR" })).toEqual([]);
  });

  test("falls back to the system locale when nothing is set", () => {
    const system = Intl.DateTimeFormat().resolvedOptions().locale;
    expect(terminalLocales({})).toEqual([system]);
  });
});

describe("findLocale", () => {
  const available = ["en", "tr", "pt-BR"];
  const toLocale = (tag: string) =>
    available.find((locale) => locale.toLowerCase() === tag.toLowerCase());

  test("matches the whole tag first, then the language", () => {
    expect(findLocale(["pt-br"], toLocale)).toBe("pt-BR");
    expect(findLocale(["tr-TR"], toLocale)).toBe("tr");
  });

  test("takes the first candidate that matches", () => {
    expect(findLocale(["de-DE", "tr-TR", "en"], toLocale)).toBe("tr");
  });

  test("returns undefined when nothing matches", () => {
    expect(findLocale(["de-DE", "pt-PT"], toLocale)).toBeUndefined();
    expect(findLocale([], toLocale)).toBeUndefined();
  });
});

describe("connectParaglide", () => {
  const project = join(import.meta.dir, "fixtures/i18n");
  const outdir = join(project, "paraglide");

  let runtime: ParaglideRuntime;
  let messages: {
    greeting(inputs: { name: string }): string;
    tasks(inputs: { count: number }): string;
  };

  const app = (count = 1) =>
    renderTest(I18nApp, {
      width: 40,
      height: 3,
      props: { messages, getLocale: () => runtime.getLocale(), count },
    });

  beforeAll(async () => {
    await compile({
      project: join(project, "project.inlang"),
      outdir,
      strategy: ["globalVariable", "custom-terminal", "baseLocale"],
      emitReadme: false,
      emitPrettierIgnore: false,
    });
    runtime = await import(join(outdir, "runtime.js"));
    messages = (await import(join(outdir, "messages.js"))).m;
    connectParaglide(runtime, { env: { LANG: "tr_TR.UTF-8" } });
  });

  afterAll(() => rm(outdir, { recursive: true, force: true }));

  test("starts in the terminal's language", () => {
    expect(runtime.getLocale()).toBe("tr");
    expect(app(3).frame()).toBe(
      "Merhaba, Ada!\n3 görev kaldı\nnumber: 1.234,5",
    );
  });

  test("setLocale redraws translated text without remounting", () => {
    const t = app();
    runtime.setLocale("en");
    expect(t.frame()).toBe("Hello, Ada!\n1 task left\nnumber: 1,234.5");
    runtime.setLocale("pt-BR");
    expect(t.frame()).toBe("Olá, Ada!\n1 tarefa restante\nnumber: 1.234,5");
  });

  test("connecting the same runtime again does nothing", () => {
    runtime.setLocale("en");
    connectParaglide(runtime, { env: { LANG: "pt_BR.UTF-8" } });
    expect(runtime.getLocale()).toBe("en");

    const t = app(2);
    runtime.setLocale("tr");
    expect(t.frame()).toBe("Merhaba, Ada!\n2 görev kaldı\nnumber: 1.234,5");
  });
});
