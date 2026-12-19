import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { renderTest } from "../src/lib/testing/index.ts";
import { decodePng, encodePng, loadIcon } from "../src/lib/tray/icon.ts";
import {
  DBusConnection,
  decodeMessage,
  encodeMessage,
  marshal,
  sessionBusPath,
  splitSignature,
  unmarshal,
  Variant,
  type DBusMessage,
} from "../src/lib/tray/linux/dbus.ts";
import { toPixmap } from "../src/lib/tray/linux/tray.ts";
import { copyMenu, numberMenu, sameMenu } from "../src/lib/tray/menu.ts";
// Not from tray/index.ts: under `bun test --aot` that file would be compiled
// ahead of time, and the compiler can't follow its re-export of Tray.svelte,
// which only the preload's plugin compiles. TrayApp.svelte then finds no `Tray`.
import { createTray } from "../src/lib/tray/tray.ts";
import type { TrayImage, TrayMenuItem } from "../src/lib/tray/index.ts";
import TrayApp from "./fixtures/TrayApp.svelte";

const fixtures = join(import.meta.dir, "fixtures/png");

/** A 2×2 image: red, green / blue, see-through */
const image: TrayImage = {
  width: 2,
  height: 2,
  pixels: new Uint8Array([
    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0,
  ]),
};

describe("PNG icons", () => {
  // Made with ImageMagick in every colour type and several bit depths. The
  // .rgba files hold what ImageMagick itself reads from them:
  // magick file.png -depth 8 RGBA:file.rgba
  const names = [
    "rgba-8",
    "rgba-16",
    "rgb-8",
    "palette-8",
    "palette-2",
    "gray-1",
    "gray-8",
    "gray-alpha-8",
  ];
  for (const name of names)
    test(`decodes ${name}.png`, async () => {
      const png = await Bun.file(join(fixtures, `${name}.png`)).bytes();
      const expected = await Bun.file(join(fixtures, `${name}.rgba`)).bytes();
      const decoded = decodePng(png);
      expect(decoded.width).toBe(4);
      expect(decoded.height).toBe(2);
      expect([...decoded.pixels]).toEqual([...expected]);
    });

  test("encodes pixels that decode to the same pixels", () => {
    const decoded = decodePng(encodePng(image));
    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect([...decoded.pixels]).toEqual([...image.pixels]);
  });

  test("loads icons from a path, PNG bytes or pixels", async () => {
    const path = join(fixtures, "rgba-8.png");
    expect((await loadIcon(path)).width).toBe(4);
    expect((await loadIcon(await Bun.file(path).bytes())).width).toBe(4);
    expect(await loadIcon(image)).toBe(image);
  });

  test("explains what is wrong with an icon", async () => {
    await expect(loadIcon("missing.png")).rejects.toThrow(
      'The tray icon "missing.png" does not exist',
    );
    await expect(loadIcon(new Uint8Array([1, 2, 3]))).rejects.toThrow(
      "The tray icon is not a PNG file.",
    );
    await expect(
      loadIcon({ width: 2, height: 2, pixels: new Uint8Array(3) }),
    ).rejects.toThrow("A 2×2 tray image needs 16 bytes of pixels");
  });

  test("converts pixels to the ARGB order Linux trays use", () => {
    const [width, height, argb] = toPixmap(image);
    expect([width, height]).toEqual([2, 2]);
    expect([...argb.subarray(0, 8)]).toEqual([255, 255, 0, 0, 255, 0, 255, 0]);
  });
});

describe("tray menus", () => {
  const menu: TrayMenuItem[] = [
    { label: "Open", onclick: () => {} },
    { separator: true },
    { label: "More", items: [{ label: "Inner", checked: false }] },
  ];

  test("numbers items depth first, starting at 1", () => {
    const { tree, actions } = numberMenu(menu);
    expect(tree.map((node) => node.id)).toEqual([1, 2, 3]);
    expect(tree[2]!.children[0]!.id).toBe(4);
    expect([...actions.keys()]).toEqual([1, 3, 4]);
  });

  test("copies menus and says which item is broken", () => {
    const copy = copyMenu(menu);
    expect(copy).toEqual(menu);
    expect(copy[0]).not.toBe(menu[0]);
    expect(() => copyMenu([{ label: "Fine" }, {} as TrayMenuItem])).toThrow(
      "Tray menu item 2 needs a label",
    );
  });

  test("compares how menus look, not their click handlers", () => {
    const same = copyMenu(menu);
    (same[0] as { onclick?: () => void }).onclick = () => {};
    expect(sameMenu(menu, same)).toBe(true);
    expect(sameMenu(menu, [{ label: "Open" }])).toBe(false);
    expect(
      sameMenu(menu, [
        menu[0]!,
        menu[1]!,
        { label: "More", items: [{ label: "Inner", checked: true }] },
      ]),
    ).toBe(false);
  });
});

describe("D-Bus messages", () => {
  test("splits signatures into complete types", () => {
    expect(splitSignature("sa{sv}as(ia{sv}av)u")).toEqual([
      "s",
      "a{sv}",
      "as",
      "(ia{sv}av)",
      "u",
    ]);
  });

  test("reads back what it writes, with padding between values", () => {
    const signature = "ybnqiuxtdsogva{sv}a(ii)ay";
    const values = [
      7,
      true,
      -2,
      3,
      -4,
      5,
      -6n,
      7n,
      1.5,
      "hello",
      "/a/b",
      "a{sv}",
      new Variant("(sb)", ["x", false]),
      [
        ["one", new Variant("i", 1)],
        ["two", new Variant("as", ["a", "b"])],
      ],
      [
        [1, 2],
        [3, 4],
      ],
      new Uint8Array([1, 2, 3]),
    ];
    expect(unmarshal(signature, marshal(signature, values))).toEqual(values);
  });

  test("aligns array elements even when the array is empty", () => {
    // u32 length, then padding to 8 for the (empty) struct elements
    expect([...marshal("a(ii)", [[]])]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test("encodes and decodes whole messages", () => {
    const message: DBusMessage = {
      type: 1,
      flags: 0,
      serial: 42,
      path: "/StatusNotifierItem",
      interface: "org.kde.StatusNotifierItem",
      member: "Activate",
      destination: ":1.5",
      signature: "ii",
      body: [10, -20],
    };
    const bytes = encodeMessage(message);
    expect(decodeMessage(bytes.subarray(0, bytes.length - 1))).toBeNull();
    const decoded = decodeMessage(bytes)!;
    expect(decoded.length).toBe(bytes.length);
    expect(decoded.message).toMatchObject(message);
  });

  test("finds the session bus socket", () => {
    expect(
      sessionBusPath({
        DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus,guid=abc",
      }),
    ).toBe("/run/user/1000/bus");
    expect(sessionBusPath({ XDG_RUNTIME_DIR: "/run/user/7" })).toBe(
      "/run/user/7/bus",
    );
    expect(() =>
      sessionBusPath({ DBUS_SESSION_BUS_ADDRESS: "tcp:host=x,port=1" }),
    ).toThrow("has no unix socket path");
    expect(() => sessionBusPath({})).toThrow("needs a desktop session");
  });
});

// The Linux tray against a private bus, with this test as the tray host
const can_run_bus =
  process.platform === "linux" && Bun.which("dbus-daemon") !== null;

describe.skipIf(!can_run_bus)("the Linux tray", () => {
  let dir: string;
  let daemon: Bun.Subprocess<"ignore", "pipe", "inherit">;
  let saved_address: string | undefined;
  let host: DBusConnection;
  const registered: string[] = [];
  const signals: DBusMessage[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "mudui-tray-"));
    daemon = Bun.spawn(
      [
        "dbus-daemon",
        "--session",
        "--nofork",
        "--nopidfile",
        "--print-address=1",
        `--address=unix:path=${join(dir, "bus")}`,
      ],
      { stdout: "pipe", stderr: "inherit" },
    );
    const reader = daemon.stdout.getReader();
    let address = "";
    while (!address.includes("\n")) {
      const { value, done } = await reader.read();
      if (done) break;
      address += new TextDecoder().decode(value);
    }
    reader.releaseLock();

    saved_address = process.env.DBUS_SESSION_BUS_ADDRESS;
    process.env.DBUS_SESSION_BUS_ADDRESS = address.trim();

    host = await DBusConnection.session();
    await becomeWatcher(host, registered);
    await host.call({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "AddMatch",
      signature: "s",
      body: ["type='signal'"],
    });
    host.onSignal((message) => signals.push(message));
  });

  afterAll(async () => {
    host?.close();
    daemon?.kill();
    if (saved_address === undefined)
      delete process.env.DBUS_SESSION_BUS_ADDRESS;
    else process.env.DBUS_SESSION_BUS_ADDRESS = saved_address;
    await rm(dir, { recursive: true, force: true });
  });

  test("shows the icon, menu and tooltip, and reports clicks", async () => {
    const clicks: string[] = [];
    registered.length = 0;
    const tray = await createTray({
      icon: image,
      title: "Test app",
      tooltip: "All good",
      onclick: () => clicks.push("icon"),
      onmiddleclick: () => clicks.push("middle"),
      menu: [
        { label: "Say_hi", onclick: () => clicks.push("hi") },
        { separator: true },
        { label: "Off", disabled: true, onclick: () => clicks.push("off") },
      ],
    });

    expect(registered).toHaveLength(1);
    const item = registered[0]!;
    expect(item).toStartWith("org.kde.StatusNotifierItem-");

    const [properties] = await host.call({
      destination: item,
      path: "/StatusNotifierItem",
      interface: "org.freedesktop.DBus.Properties",
      member: "GetAll",
      signature: "s",
      body: ["org.kde.StatusNotifierItem"],
    });
    const props = Object.fromEntries(
      (properties as [string, Variant][]).map(([key, value]) => [
        key,
        value.value,
      ]),
    );
    expect(props.Title).toBe("Test app");
    expect(props.ToolTip).toEqual(["", [], "Test app", "All good"]);
    expect(props.ItemIsMenu).toBe(false);
    expect(props.Menu).toBe("/MenuBar");
    expect(props.IconPixmap).toEqual([toPixmap(image)]);

    const [, layout] = await callMenu(host, item, "GetLayout", "iias", [
      0,
      -1,
      [],
    ]);
    const labels = (layout as [number, unknown, Variant[]])[2].map((child) => {
      const [id, child_props] = child.value as [number, [string, Variant][]];
      const found = child_props.find(([key]) => key === "label");
      return `${id}:${found?.[1].value ?? "separator"}`;
    });
    expect(labels).toEqual(["1:Say__hi", "2:separator", "3:Off"]);

    await callMenu(host, item, "Event", "isvu", [
      1,
      "clicked",
      new Variant("s", ""),
      0,
    ]);
    await callMenu(host, item, "Event", "isvu", [
      3,
      "clicked",
      new Variant("s", ""),
      0,
    ]);
    for (const member of ["Activate", "SecondaryActivate"])
      await host.call({
        destination: item,
        path: "/StatusNotifierItem",
        interface: "org.kde.StatusNotifierItem",
        member,
        signature: "ii",
        body: [0, 0],
      });
    await until(() => clicks.length === 3);
    // the disabled item never runs
    expect(clicks).toEqual(["hi", "icon", "middle"]);

    signals.length = 0;
    await tray.update({ tooltip: "Busy" });
    await tray.update({ menu: [{ label: "Changed" }] });
    await until(() => signals.some((s) => s.member === "LayoutUpdated"));
    expect(signals.map((s) => s.member)).toContain("NewToolTip");
    expect(signals.find((s) => s.member === "LayoutUpdated")?.body).toEqual([
      2, 0,
    ]);

    tray.close();
    expect(tray.closed).toBe(true);
    await until(async () => !(await hasOwner(host, item)));
  });

  test("registers again when the tray host restarts", async () => {
    registered.length = 0;
    const tray = await createTray({ icon: image });
    expect(registered).toHaveLength(1);

    // the host goes away and a new one starts
    await host.call({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "ReleaseName",
      signature: "s",
      body: ["org.kde.StatusNotifierWatcher"],
    });
    const new_host = await DBusConnection.session();
    const registered_again: string[] = [];
    await becomeWatcher(new_host, registered_again);
    await until(() => registered_again.length === 1);
    expect(registered_again[0]).toBe(registered[0]!);

    tray.close();
    new_host.close();
    await until(
      async () => !(await hasOwner(host, "org.kde.StatusNotifierWatcher")),
    );
    await becomeWatcher(host, registered);
  });

  test("the Tray component follows its props and goes away on unmount", async () => {
    registered.length = 0;
    const clicks: string[] = [];
    const errors: Error[] = [];
    const t = renderTest(TrayApp, {
      props: { icon: image, clicks, errors },
      width: 20,
      height: 3,
    });
    await until(() => registered.length === 1);
    const item = registered[0]!;
    const tooltip = async () => {
      const [value] = await host.call({
        destination: item,
        path: "/StatusNotifierItem",
        interface: "org.freedesktop.DBus.Properties",
        member: "Get",
        signature: "ss",
        body: ["org.kde.StatusNotifierItem", "ToolTip"],
      });
      return ((value as Variant).value as string[])[3];
    };
    expect(await tooltip()).toBe("Running");

    t.clickText("running");
    await until(async () => (await tooltip()) === "Paused");

    // the menu follows the state too
    const [, layout] = await callMenu(host, item, "GetLayout", "iias", [
      0,
      -1,
      ["toggle-state"],
    ]);
    const [, first] = (layout as [number, unknown, Variant[]])[2][0]!.value as [
      number,
      [string, Variant][],
    ];
    expect(first).toEqual([["toggle-state", new Variant("i", 1)]]);

    t.unmount();
    await until(async () => !(await hasOwner(host, item)));
    expect(errors).toEqual([]);
  });
});

/** Answers RegisterStatusNotifierItem like a tray host, recording the names */
async function becomeWatcher(bus: DBusConnection, registered: string[]) {
  bus.export("/StatusNotifierWatcher", (message) => {
    if (message.member === "RegisterStatusNotifierItem")
      registered.push(message.body[0] as string);
    return undefined;
  });
  await bus.call({
    destination: "org.freedesktop.DBus",
    path: "/org/freedesktop/DBus",
    interface: "org.freedesktop.DBus",
    member: "RequestName",
    signature: "su",
    body: ["org.kde.StatusNotifierWatcher", 0],
  });
}

function callMenu(
  bus: DBusConnection,
  destination: string,
  member: string,
  signature: string,
  body: unknown[],
) {
  return bus.call({
    destination,
    path: "/MenuBar",
    interface: "com.canonical.dbusmenu",
    member,
    signature,
    body,
  });
}

async function hasOwner(bus: DBusConnection, name: string): Promise<boolean> {
  const [owned] = await bus.call({
    destination: "org.freedesktop.DBus",
    path: "/org/freedesktop/DBus",
    interface: "org.freedesktop.DBus",
    member: "NameHasOwner",
    signature: "s",
    body: [name],
  });
  return owned as boolean;
}

async function until(
  condition: () => boolean | Promise<boolean>,
  timeout = 2000,
): Promise<void> {
  const start = Date.now();
  while (!(await condition())) {
    if (Date.now() - start > timeout)
      throw new Error("Timed out waiting for a condition");
    await Bun.sleep(5);
  }
}
