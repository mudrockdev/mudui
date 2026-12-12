import { afterEach, describe, expect, test } from "bun:test";
import { renderTest } from "mudui/testing";
import App from "../src/App.svelte";
import { setUpLanguage } from "../src/lib/language.ts";
import { TaskStore, sampleData, type Data } from "../src/lib/tasks.svelte.ts";

// The language setup lasts for the whole test run, so every test uses this
// one store. `LANG=C` means the terminal asks for no language: English.
const store = new TaskStore(sampleData());
setUpLanguage(store, { LANG: "C" });

/** Renders the app on fresh sample data, which also resets the settings */
function setup(view?: "settings" | "activity") {
  store.load(sampleData());
  return renderTest(App, {
    width: 90,
    height: 22,
    props: {
      store,
      save: async (_data: Data) => {},
      autosaveDelay: 0,
      start: { view },
    },
  });
}

afterEach(() => {
  // the other test files expect English
  store.settings.language = "auto";
});

describe("language", () => {
  test("follows the language setting without restarting", () => {
    const t = setup();
    expect(t.frame()).toContain("Inbox · 2 open");

    store.settings.language = "tr";
    const frame = t.frame();
    expect(frame).toContain("Görevler");
    expect(frame).toContain("Inbox · 2 açık");
    expect(frame).toContain("1/8 bitti");
    expect(frame).toContain("n ekle");

    store.settings.language = "auto";
    expect(t.frame()).toContain("Inbox · 2 open");
    t.unmount();
  });

  test("the settings page names each language in itself", () => {
    const t = setup("settings");
    const frame = t.frame();
    expect(frame).toContain("Language");
    expect(frame).toContain("Terminal (English)");
    expect(frame).toContain("Türkçe");

    t.clickText("Türkçe");
    expect(store.settings.language).toBe("tr");
    expect(t.frame()).toContain("Dil");
    expect(t.frame()).toContain("━━● açık   Biten görevleri göster");
    // numbers are formatted for the language too
    expect(t.frame()).toContain("0,5 sn");
    t.unmount();
  });

  test("a saved language that the app doesn't have is ignored", () => {
    const t = setup();
    store.settings.language = "de";
    expect(t.frame()).toContain("Inbox · 2 open");
    t.unmount();
  });

  test("dialogs, the activity log and plurals are translated", () => {
    const t = setup();
    store.settings.language = "tr";
    t.press("space");
    expect(t.frame()).toContain("Bitti: Try mudtasks");

    t.press("D");
    expect(t.frame()).toContain("“Inbox” ve içindeki 3 görev silinsin mi?");
    expect(t.frame()).toContain("İptal");
    t.press("Escape");

    t.press("4");
    expect(t.frame()).toContain("“Try mudtasks — press ? for help” bitti");
    t.unmount();
  });
});
