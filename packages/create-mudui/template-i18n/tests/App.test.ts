import { expect, test } from "bun:test";
import { connectParaglide } from "mudui/i18n";
import { renderTest } from "mudui/testing";
import App from "../src/App.svelte";
import * as runtime from "../src/paraglide/runtime.js";

// LANG=C: the terminal asks for no language, so the tests start in English
connectParaglide(runtime, { env: { LANG: "C" } });

test("increments the counter", () => {
  const t = renderTest(App, { width: 40, height: 10 });
  expect(t.frame()).toContain("Count: 0");

  t.press("Enter");
  expect(t.frame()).toContain("Count: 1");

  t.press("q");
  expect(t.app.exited).toBe(true);
});

test("l switches the language", () => {
  const t = renderTest(App, { width: 40, height: 10 });
  t.press("Enter");

  t.press("l");
  expect(t.frame()).toContain("Sayı: 1");
  expect(t.frame()).toContain("l dil");

  t.press("l");
  expect(t.frame()).toContain("Count: 1");
  t.unmount();
});
