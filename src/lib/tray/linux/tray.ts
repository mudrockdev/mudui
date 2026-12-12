/**
 * The Linux tray: a StatusNotifierItem with a dbusmenu menu, both served
 * over the D-Bus session bus. KDE Plasma, COSMIC, XFCE, Cinnamon, LXQt,
 * Budgie and waybar show these. GNOME needs the "AppIndicator and
 * KStatusNotifierItem Support" extension.
 *
 * - https://www.freedesktop.org/wiki/Specifications/StatusNotifierItem/
 * - https://github.com/AyatanaIndicators/libdbusmenu (com.canonical.dbusmenu)
 */
import {
  isSeparator,
  numberMenu,
  sameMenu,
  type NumberedItem,
} from "../menu.js";
import type {
  TrayBackend,
  TrayEvents,
  TrayImage,
  TrayMenuAction,
  TrayState,
} from "../types.js";
import {
  DBusConnection,
  DBusError,
  Variant,
  type DBusMessage,
  type Reply,
} from "./dbus.js";

const ITEM_PATH = "/StatusNotifierItem";
const MENU_PATH = "/MenuBar";
const WATCHER = "org.kde.StatusNotifierWatcher";
const ITEM_INTERFACE = "org.kde.StatusNotifierItem";
const MENU_INTERFACE = "com.canonical.dbusmenu";
const PROPERTIES = "org.freedesktop.DBus.Properties";
const INTROSPECTABLE = "org.freedesktop.DBus.Introspectable";

/** Tells trays in the same process apart on the bus */
let trays_created = 0;

export async function createLinuxTray(
  initial: TrayState,
  events: TrayEvents,
): Promise<TrayBackend> {
  const bus = await DBusConnection.session();
  try {
    return await LinuxTray.start(bus, initial, events);
  } catch (error) {
    bus.close();
    throw error;
  }
}

class LinuxTray implements TrayBackend {
  #state: TrayState;
  #pixmaps: [number, number, Uint8Array][];
  #menu: ReturnType<typeof numberMenu>;
  /** Goes up on every menu change, so hosts know to fetch the menu again */
  #revision = 1;
  #name: string;

  private constructor(
    readonly bus: DBusConnection,
    state: TrayState,
    readonly events: TrayEvents,
  ) {
    this.#state = state;
    this.#pixmaps = [toPixmap(state.image)];
    this.#menu = numberMenu(state.menu);
    this.#name = `org.kde.StatusNotifierItem-${process.pid}-${++trays_created}`;
  }

  static async start(
    bus: DBusConnection,
    state: TrayState,
    events: TrayEvents,
  ): Promise<LinuxTray> {
    const tray = new LinuxTray(bus, state, events);
    bus.export(ITEM_PATH, (message) => tray.#answer_item(message));
    bus.export(MENU_PATH, (message) => tray.#answer_menu(message));

    await bus.call({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "RequestName",
      signature: "su",
      body: [tray.#name, 4], // 4: fail instead of waiting in line for the name
    });

    // the tray host can restart (or start after us): register again when it does
    await bus.call({
      destination: "org.freedesktop.DBus",
      path: "/org/freedesktop/DBus",
      interface: "org.freedesktop.DBus",
      member: "AddMatch",
      signature: "s",
      body: [
        `type='signal',sender='org.freedesktop.DBus',interface='org.freedesktop.DBus',member='NameOwnerChanged',arg0='${WATCHER}'`,
      ],
    });
    bus.onSignal((message) => {
      const [name, , new_owner] = message.body as [string, string, string];
      if (
        message.member === "NameOwnerChanged" &&
        name === WATCHER &&
        new_owner
      )
        // a failure here leaves the icon hidden until the next restart of
        // the host, which is all we could do about it anyway
        tray.#register().catch(() => {});
    });

    await tray.#register();
    return tray;
  }

  update(state: TrayState): void {
    const old = this.#state;
    this.#state = state;
    const changed: string[] = [];

    if (state.image !== old.image) {
      this.#pixmaps = [toPixmap(state.image)];
      this.#signal("NewIcon");
      changed.push("IconPixmap");
    }
    if (state.title !== old.title) {
      this.#signal("NewTitle");
      changed.push("Title");
    }
    if (state.title !== old.title || state.tooltip !== old.tooltip) {
      this.#signal("NewToolTip");
      changed.push("ToolTip");
    }
    if (state.clickable !== old.clickable) changed.push("ItemIsMenu");
    // the new menu has the new click handlers, even when it looks the same
    this.#menu = numberMenu(state.menu);
    if (!sameMenu(state.menu, old.menu)) {
      this.#revision++;
      this.bus.emit(MENU_PATH, MENU_INTERFACE, "LayoutUpdated", "ui", [
        this.#revision,
        0,
      ]);
    }

    // newer hosts watch property changes instead of the New… signals
    if (changed.length > 0) {
      const all = new Map(this.#item_properties());
      this.bus.emit(ITEM_PATH, PROPERTIES, "PropertiesChanged", "sa{sv}as", [
        ITEM_INTERFACE,
        changed.map((name) => [name, all.get(name)]),
        [],
      ]);
    }
  }

  close(): void {
    // closing the connection gives up our name, which removes the icon
    this.bus.close();
  }

  async #register(): Promise<void> {
    try {
      await this.bus.call({
        destination: WATCHER,
        path: "/StatusNotifierWatcher",
        interface: WATCHER,
        member: "RegisterStatusNotifierItem",
        signature: "s",
        body: [this.#name],
      });
    } catch (error) {
      // No tray host is running yet. That's fine: we register when one starts.
      if (
        error instanceof DBusError &&
        (error.type === "org.freedesktop.DBus.Error.ServiceUnknown" ||
          error.type === "org.freedesktop.DBus.Error.NameHasNoOwner")
      )
        return;
      if (!this.bus.closed) throw error;
    }
  }

  #signal(member: string): void {
    this.bus.emit(ITEM_PATH, ITEM_INTERFACE, member);
  }

  // -------------------------------------------------------------------------
  // org.kde.StatusNotifierItem

  #item_properties(): [string, Variant][] {
    const { title, tooltip, clickable } = this.#state;
    const no_pixmaps: [number, number, Uint8Array][] = [];
    return [
      ["Category", new Variant("s", "ApplicationStatus")],
      ["Id", new Variant("s", title || "mudui")],
      ["Title", new Variant("s", title)],
      ["Status", new Variant("s", "Active")],
      ["WindowId", new Variant("i", 0)],
      ["IconThemePath", new Variant("s", "")],
      ["IconName", new Variant("s", "")],
      ["IconPixmap", new Variant("a(iiay)", this.#pixmaps)],
      ["OverlayIconName", new Variant("s", "")],
      ["OverlayIconPixmap", new Variant("a(iiay)", no_pixmaps)],
      ["AttentionIconName", new Variant("s", "")],
      ["AttentionIconPixmap", new Variant("a(iiay)", no_pixmaps)],
      ["AttentionMovieName", new Variant("s", "")],
      [
        "ToolTip",
        new Variant("(sa(iiay)ss)", ["", no_pixmaps, title, tooltip]),
      ],
      // when true, hosts open the menu on left-click instead of calling Activate
      ["ItemIsMenu", new Variant("b", !clickable)],
      ["Menu", new Variant("o", MENU_PATH)],
    ];
  }

  #answer_item(message: DBusMessage): Reply | undefined {
    const properties = answerProperties(message, ITEM_INTERFACE, () =>
      this.#item_properties(),
    );
    if (properties !== null) return properties;
    if (message.interface === INTROSPECTABLE)
      return { signature: "s", body: [ITEM_XML] };

    switch (message.member) {
      case "Activate":
        if (this.#state.clickable) defer(() => this.events.click());
        return;
      case "SecondaryActivate":
        defer(() => this.events.middleClick());
        return;
      case "ContextMenu":
      case "Scroll":
        // hosts show the menu themselves, from the Menu property
        return;
    }
    throw unknownMethod(message);
  }

  // -------------------------------------------------------------------------
  // com.canonical.dbusmenu

  #answer_menu(message: DBusMessage): Reply | undefined {
    const properties = answerProperties(message, MENU_INTERFACE, () => [
      ["Version", new Variant("u", 3)],
      ["TextDirection", new Variant("s", "ltr")],
      ["Status", new Variant("s", "normal")],
      ["IconThemePath", new Variant("as", [])],
    ]);
    if (properties !== null) return properties;
    if (message.interface === INTROSPECTABLE)
      return { signature: "s", body: [MENU_XML] };

    const { tree, actions } = this.#menu;
    switch (message.member) {
      case "GetLayout": {
        const [parent, depth, names] = message.body as [
          number,
          number,
          string[],
        ];
        const node = parent === 0 ? null : findItem(tree, parent);
        if (parent !== 0 && !node)
          throw new DBusError(
            "org.freedesktop.DBus.Error.InvalidArgs",
            `No menu item ${parent}`,
          );
        return {
          signature: "u(ia{sv}av)",
          body: [this.#revision, layout(node, tree, depth, names)],
        };
      }
      case "GetGroupProperties": {
        const [ids, names] = message.body as [number[], string[]];
        const wanted = ids.length > 0 ? ids : [0, ...actions.keys()];
        return {
          signature: "a(ia{sv})",
          body: [
            wanted.map((id) => {
              const node = findItem(tree, id);
              return [
                id,
                filter(node ? itemProperties(node) : rootProperties(), names),
              ];
            }),
          ],
        };
      }
      case "GetProperty": {
        const [id, name] = message.body as [number, string];
        const node = findItem(tree, id);
        const value = (node ? itemProperties(node) : rootProperties()).find(
          ([key]) => key === name,
        )?.[1];
        if (!value)
          throw new DBusError(
            "org.freedesktop.DBus.Error.InvalidArgs",
            `Menu item ${id} has no property "${name}"`,
          );
        return { signature: "v", body: [value] };
      }
      case "Event": {
        const [id, event] = message.body as [number, string];
        this.#menu_event(actions.get(id), event);
        return;
      }
      case "EventGroup": {
        const [list] = message.body as [[number, string, Variant, number][]];
        const unknown: number[] = [];
        for (const [id, event] of list) {
          const action = actions.get(id);
          if (!action) unknown.push(id);
          this.#menu_event(action, event);
        }
        return { signature: "ai", body: [unknown] };
      }
      case "AboutToShow":
        return { signature: "b", body: [false] }; // the menu is always up to date
      case "AboutToShowGroup":
        return { signature: "aiai", body: [[], []] };
    }
    throw unknownMethod(message);
  }

  #menu_event(action: TrayMenuAction | undefined, event: string): void {
    if (event === "clicked" && action && !action.disabled && action.onclick)
      defer(action.onclick);
  }
}

/**
 * Converts RGBA pixels to the ARGB, big-endian pixels StatusNotifierItem
 * wants: `[width, height, bytes]`.
 */
export function toPixmap(image: TrayImage): [number, number, Uint8Array] {
  const { width, height, pixels } = image;
  const argb = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    argb[i] = pixels[i + 3]!;
    argb[i + 1] = pixels[i]!;
    argb[i + 2] = pixels[i + 1]!;
    argb[i + 3] = pixels[i + 2]!;
  }
  return [width, height, argb];
}

function rootProperties(): [string, Variant][] {
  return [["children-display", new Variant("s", "submenu")]];
}

function itemProperties(node: NumberedItem): [string, Variant][] {
  const item = node.item;
  if (isSeparator(item)) return [["type", new Variant("s", "separator")]];
  const properties: [string, Variant][] = [
    // underscores mark keyboard shortcuts in dbusmenu: double them to show them
    ["label", new Variant("s", item.label.replaceAll("_", "__"))],
    ["enabled", new Variant("b", !item.disabled)],
    ["visible", new Variant("b", true)],
  ];
  if (item.checked !== undefined) {
    properties.push(["toggle-type", new Variant("s", "checkmark")]);
    properties.push(["toggle-state", new Variant("i", item.checked ? 1 : 0)]);
  }
  if (node.children.length > 0)
    properties.push(["children-display", new Variant("s", "submenu")]);
  return properties;
}

function filter(
  properties: [string, Variant][],
  names: string[],
): [string, Variant][] {
  if (names.length === 0) return properties;
  return properties.filter(([name]) => names.includes(name));
}

type LayoutNode = [number, [string, Variant][], Variant[]];

/** Builds a dbusmenu layout: `(id, properties, children)`, `depth` levels deep (-1: all). */
function layout(
  node: NumberedItem | null,
  root: NumberedItem[],
  depth: number,
  names: string[],
): LayoutNode {
  const id = node ? node.id : 0;
  const properties = filter(
    node ? itemProperties(node) : rootProperties(),
    names,
  );
  const children = node ? node.children : root;
  return [
    id,
    properties,
    depth === 0
      ? []
      : children.map(
          (child) =>
            new Variant(
              "(ia{sv}av)",
              layout(child, root, depth < 0 ? -1 : depth - 1, names),
            ),
        ),
  ];
}

function findItem(tree: NumberedItem[], id: number): NumberedItem | null {
  for (const node of tree) {
    if (node.id === id) return node;
    const found = findItem(node.children, id);
    if (found) return found;
  }
  return null;
}

/**
 * Answers `org.freedesktop.DBus.Properties` calls. Returns `null` for calls
 * to other interfaces.
 */
function answerProperties(
  message: DBusMessage,
  interface_name: string,
  properties: () => [string, Variant][],
): Reply | undefined | null {
  if (message.interface !== PROPERTIES) return null;
  switch (message.member) {
    case "GetAll":
      return { signature: "a{sv}", body: [properties()] };
    case "Get": {
      const [, name] = message.body as [string, string];
      const value = properties().find(([key]) => key === name)?.[1];
      if (!value)
        throw new DBusError(
          "org.freedesktop.DBus.Error.UnknownProperty",
          `${interface_name} has no property "${name}"`,
        );
      return { signature: "v", body: [value] };
    }
    case "Set":
      throw new DBusError(
        "org.freedesktop.DBus.Error.PropertyReadOnly",
        "The tray's properties are read-only",
      );
  }
  throw unknownMethod(message);
}

function unknownMethod(message: DBusMessage): DBusError {
  return new DBusError(
    "org.freedesktop.DBus.Error.UnknownMethod",
    `Unknown method ${message.interface}.${message.member}`,
  );
}

/** Runs app code after the D-Bus reply is sent, so its errors stay its own */
function defer(fn: () => void): void {
  setTimeout(fn, 0);
}

const ITEM_XML = `<!DOCTYPE node PUBLIC "-//freedesktop//DTD D-BUS Object Introspection 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/introspect.dtd">
<node>
  <interface name="org.kde.StatusNotifierItem">
    <property name="Category" type="s" access="read"/>
    <property name="Id" type="s" access="read"/>
    <property name="Title" type="s" access="read"/>
    <property name="Status" type="s" access="read"/>
    <property name="WindowId" type="i" access="read"/>
    <property name="IconThemePath" type="s" access="read"/>
    <property name="IconName" type="s" access="read"/>
    <property name="IconPixmap" type="a(iiay)" access="read"/>
    <property name="OverlayIconName" type="s" access="read"/>
    <property name="OverlayIconPixmap" type="a(iiay)" access="read"/>
    <property name="AttentionIconName" type="s" access="read"/>
    <property name="AttentionIconPixmap" type="a(iiay)" access="read"/>
    <property name="AttentionMovieName" type="s" access="read"/>
    <property name="ToolTip" type="(sa(iiay)ss)" access="read"/>
    <property name="ItemIsMenu" type="b" access="read"/>
    <property name="Menu" type="o" access="read"/>
    <method name="ContextMenu"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
    <method name="Activate"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
    <method name="SecondaryActivate"><arg name="x" type="i" direction="in"/><arg name="y" type="i" direction="in"/></method>
    <method name="Scroll"><arg name="delta" type="i" direction="in"/><arg name="orientation" type="s" direction="in"/></method>
    <signal name="NewTitle"/>
    <signal name="NewIcon"/>
    <signal name="NewAttentionIcon"/>
    <signal name="NewOverlayIcon"/>
    <signal name="NewToolTip"/>
    <signal name="NewStatus"><arg name="status" type="s"/></signal>
  </interface>
  <interface name="org.freedesktop.DBus.Properties">
    <method name="Get"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="out"/></method>
    <method name="GetAll"><arg type="s" direction="in"/><arg type="a{sv}" direction="out"/></method>
    <signal name="PropertiesChanged"><arg type="s"/><arg type="a{sv}"/><arg type="as"/></signal>
  </interface>
  <interface name="org.freedesktop.DBus.Introspectable">
    <method name="Introspect"><arg type="s" direction="out"/></method>
  </interface>
</node>`;

const MENU_XML = `<!DOCTYPE node PUBLIC "-//freedesktop//DTD D-BUS Object Introspection 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/introspect.dtd">
<node>
  <interface name="com.canonical.dbusmenu">
    <property name="Version" type="u" access="read"/>
    <property name="TextDirection" type="s" access="read"/>
    <property name="Status" type="s" access="read"/>
    <property name="IconThemePath" type="as" access="read"/>
    <method name="GetLayout"><arg type="i" direction="in"/><arg type="i" direction="in"/><arg type="as" direction="in"/><arg type="u" direction="out"/><arg type="(ia{sv}av)" direction="out"/></method>
    <method name="GetGroupProperties"><arg type="ai" direction="in"/><arg type="as" direction="in"/><arg type="a(ia{sv})" direction="out"/></method>
    <method name="GetProperty"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="out"/></method>
    <method name="Event"><arg type="i" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="in"/><arg type="u" direction="in"/></method>
    <method name="EventGroup"><arg type="a(isvu)" direction="in"/><arg type="ai" direction="out"/></method>
    <method name="AboutToShow"><arg type="i" direction="in"/><arg type="b" direction="out"/></method>
    <method name="AboutToShowGroup"><arg type="ai" direction="in"/><arg type="ai" direction="out"/><arg type="ai" direction="out"/></method>
    <signal name="ItemsPropertiesUpdated"><arg type="a(ia{sv})"/><arg type="a(ias)"/></signal>
    <signal name="LayoutUpdated"><arg type="u"/><arg type="i"/></signal>
    <signal name="ItemActivationRequested"><arg type="i"/><arg type="u"/></signal>
  </interface>
  <interface name="org.freedesktop.DBus.Properties">
    <method name="Get"><arg type="s" direction="in"/><arg type="s" direction="in"/><arg type="v" direction="out"/></method>
    <method name="GetAll"><arg type="s" direction="in"/><arg type="a{sv}" direction="out"/></method>
  </interface>
  <interface name="org.freedesktop.DBus.Introspectable">
    <method name="Introspect"><arg type="s" direction="out"/></method>
  </interface>
</node>`;
