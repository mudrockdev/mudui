/**
 * The macOS tray: an NSStatusItem in the menu bar, made by calling the
 * Objective-C runtime through `bun:ffi`.
 *
 * AppKit normally runs its own event loop, which would block Bun's. Instead
 * we take AppKit's events off its queue on a timer and hand them on, much
 * like the Windows tray does with window messages. AppKit only works on the
 * main thread, which is where Bun runs JavaScript.
 */
import {
  CFunction,
  dlopen,
  JSCallback,
  type FFITypeOrString,
  type Pointer,
} from "bun:ffi";
import { encodePng } from "./icon.js";
import {
  isSeparator,
  numberMenu,
  sameMenu,
  type NumberedItem,
} from "./menu.js";
import type {
  TrayBackend,
  TrayEvents,
  TrayImage,
  TrayMenuAction,
  TrayState,
} from "./types.js";

/** NSApplicationActivationPolicyAccessory: no Dock icon and no menu bar of our own */
const ACCESSORY_APP = 1;
/** NSVariableStatusItemLength: as wide as the icon */
const VARIABLE_LENGTH = -1;
/** Height of the icon in the menu bar, in points */
const ICON_HEIGHT = 18;
// NSEventType values and their NSEventMask bits
const LEFT_MOUSE_UP = 2;
const RIGHT_MOUSE_UP = 4;
const OTHER_MOUSE_UP = 26;
/** NSEventModifierFlagControl: control-click counts as a right-click */
const CONTROL_KEY = 1 << 18;
/** NSEventMaskAny */
const ANY_EVENT = 0xffff_ffff_ffff_ffffn;
/** NSControlStateValueOn and Off */
const CHECKED = 1;
const UNCHECKED = 0;
/** How often to check for clicks, in milliseconds */
const POLL_INTERVAL = 50;

const RTLD_NOW = 0x2;
const RTLD_GLOBAL = 0x8;

type Id = Pointer;
type ArgType = "ptr" | "i64" | "u64" | "bool" | "f64";
type ResultType = "ptr" | "void" | "i64" | "u64";

let runtime: Runtime | null = null;

function load() {
  const system = dlopen("/usr/lib/libSystem.B.dylib", {
    dlopen: { args: ["cstring", "i32"], returns: "ptr" },
    dlsym: { args: ["ptr", "cstring"], returns: "ptr" },
  }).symbols;

  // loading AppKit registers its classes with the Objective-C runtime
  if (
    !system.dlopen(
      "/System/Library/Frameworks/AppKit.framework/AppKit",
      RTLD_NOW | RTLD_GLOBAL,
    )
  )
    throw new Error("Could not load AppKit, which the macOS tray needs.");

  const objc_path = "/usr/lib/libobjc.A.dylib";
  const objc = dlopen(objc_path, {
    objc_getClass: { args: ["cstring"], returns: "ptr" },
    sel_registerName: { args: ["cstring"], returns: "ptr" },
    objc_allocateClassPair: { args: ["ptr", "cstring", "u64"], returns: "ptr" },
    objc_registerClassPair: { args: ["ptr"], returns: "void" },
    class_addMethod: {
      args: ["ptr", "ptr", "ptr", "cstring"],
      returns: "bool",
    },
    objc_autoreleasePoolPush: { args: [], returns: "ptr" },
    objc_autoreleasePoolPop: { args: ["ptr"], returns: "void" },
  }).symbols;

  // objc_msgSend is called with a different signature for every method, so
  // we look up its address once and make a typed function per signature
  const objc_handle = system.dlopen(objc_path, RTLD_NOW);
  const msg_send = objc_handle && system.dlsym(objc_handle, "objc_msgSend");
  if (!msg_send)
    throw new Error("Could not find objc_msgSend, which the macOS tray needs.");

  const senders = new Map<string, (...args: unknown[]) => unknown>();
  const sender = (args: ArgType[], returns: ResultType) => {
    const key = `${args.join(",")}:${returns}`;
    let fn = senders.get(key);
    if (!fn) {
      fn = CFunction({
        ptr: msg_send,
        args: ["ptr", "ptr", ...args] as FFITypeOrString[],
        returns,
      }) as unknown as (...args: unknown[]) => unknown;
      senders.set(key, fn);
    }
    return fn;
  };

  const selectors = new Map<string, Pointer>();
  const sel = (name: string): Pointer => {
    let selector = selectors.get(name);
    if (!selector) {
      selector = objc.sel_registerName(name) as Pointer;
      selectors.set(name, selector);
    }
    return selector;
  };

  return {
    objc,
    sel,
    cls: (name: string) => objc.objc_getClass(name) as Id,
    /** Sends a message whose arguments are all objects (or none), returning an object */
    send: (target: Id | null, selector: string, ...args: (Id | null)[]) =>
      sender(
        args.map(() => "ptr"),
        "ptr",
      )(target, sel(selector), ...args) as Id | null,
    /** Sends a message with typed arguments */
    sendTyped: (
      returns: ResultType,
      target: Id | null,
      selector: string,
      args: [ArgType, unknown][],
    ) =>
      sender(
        args.map(([type]) => type),
        returns,
      )(target, sel(selector), ...args.map(([, value]) => value)),
  };
}

type Runtime = ReturnType<typeof load>;

/** Each tray's click target object, by its address */
const targets = new Map<number, MacTray>();
let target_class: Id | null = null;
let app: Id | null = null;
/** Callbacks the target class calls; they must live as long as the process */
const keep_alive: JSCallback[] = [];

export async function createMacTray(
  state: TrayState,
  events: TrayEvents,
): Promise<TrayBackend> {
  runtime ??= load();
  return new MacTray(runtime, state, events);
}

/** Sets up NSApp and the class our clicks are sent to, once per process */
function setUp(rt: Runtime): void {
  if (app) return;
  app = rt.send(rt.cls("NSApplication"), "sharedApplication");
  rt.sendTyped("void", app, "setActivationPolicy:", [["i64", ACCESSORY_APP]]);
  rt.send(app, "finishLaunching");

  // Objective-C classes can't be removed or replaced, so another copy of
  // mudui in this process needs its own class, calling its own callbacks
  const name = `MuduiTrayTarget${process.pid}${Math.random().toString(36).slice(2)}`;

  const on_status_item = new JSCallback(
    (self: Pointer) => targets.get(Number(self))?.onStatusItemClick(),
    { args: ["ptr", "ptr", "ptr"], returns: "void" },
  );
  const on_menu_item = new JSCallback(
    (self: Pointer, _selector: Pointer, item: Pointer) =>
      targets.get(Number(self))?.onMenuItemClick(item),
    { args: ["ptr", "ptr", "ptr"], returns: "void" },
  );
  keep_alive.push(on_status_item, on_menu_item);

  target_class = rt.objc.objc_allocateClassPair(
    rt.cls("NSObject"),
    name,
    0,
  ) as Id;
  // "v@:@": returns nothing, takes self, the selector and the sender
  rt.objc.class_addMethod(
    target_class,
    rt.sel("statusItemClicked:"),
    on_status_item.ptr,
    "v@:@",
  );
  rt.objc.class_addMethod(
    target_class,
    rt.sel("menuItemClicked:"),
    on_menu_item.ptr,
    "v@:@",
  );
  rt.objc.objc_registerClassPair(target_class);
}

class MacTray implements TrayBackend {
  #state: TrayState;
  #actions: Map<number, TrayMenuAction>;
  #item: Id;
  #button: Id;
  #target: Id;
  #menu: Id | null = null;
  #menu_wanted = false;
  #timer: ReturnType<typeof setInterval>;
  #closed = false;
  // kept for every poll: [NSDate distantPast] and the default run loop mode
  #now: Id;
  #mode: Id;

  constructor(
    readonly rt: Runtime,
    state: TrayState,
    readonly events: TrayEvents,
  ) {
    this.#state = state;
    this.#actions = numberMenu(state.menu).actions;
    const pool = rt.objc.objc_autoreleasePoolPush();
    try {
      setUp(rt);

      const status_bar = rt.send(rt.cls("NSStatusBar"), "systemStatusBar");
      const item = rt.sendTyped("ptr", status_bar, "statusItemWithLength:", [
        ["f64", VARIABLE_LENGTH],
      ]) as Id | null;
      if (!item) throw new Error("Could not create the macOS menu bar item.");
      // the status bar does not keep the item alive on its own
      this.#item = rt.send(item, "retain")!;
      this.#button = rt.send(item, "button")!;

      this.#target = rt.send(rt.send(target_class, "alloc"), "init")!;
      targets.set(Number(this.#target), this);
      rt.send(this.#button, "setTarget:", this.#target);
      rt.sendTyped("void", this.#button, "setAction:", [
        ["ptr", rt.sel("statusItemClicked:")],
      ]);
      rt.sendTyped("i64", this.#button, "sendActionOn:", [
        [
          "u64",
          (1 << LEFT_MOUSE_UP) | (1 << RIGHT_MOUSE_UP) | (1 << OTHER_MOUSE_UP),
        ],
      ]);

      this.#now = rt.send(rt.send(rt.cls("NSDate"), "distantPast"), "retain")!;
      this.#mode = rt.send(this.#string("kCFRunLoopDefaultMode"), "retain")!;

      this.#show_image(state.image);
      this.#show_tooltip();
      this.#menu = this.#build_menu(numberMenu(state.menu).tree);
    } catch (error) {
      // don't leave an empty item in the menu bar
      this.#release();
      throw error;
    } finally {
      rt.objc.objc_autoreleasePoolPop(pool);
    }

    this.#timer = setInterval(() => this.#poll(), POLL_INTERVAL);
  }

  update(state: TrayState): void {
    if (this.#closed) return;
    const old = this.#state;
    this.#state = state;
    this.#actions = numberMenu(state.menu).actions;
    const pool = this.rt.objc.objc_autoreleasePoolPush();
    try {
      if (state.image !== old.image) this.#show_image(state.image);
      if (state.tooltip !== old.tooltip || state.title !== old.title)
        this.#show_tooltip();
      if (!sameMenu(state.menu, old.menu)) {
        if (this.#menu) this.rt.send(this.#menu, "release");
        this.#menu = this.#build_menu(numberMenu(state.menu).tree);
      }
    } finally {
      this.rt.objc.objc_autoreleasePoolPop(pool);
    }
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#timer);
    const pool = this.rt.objc.objc_autoreleasePoolPush();
    try {
      this.#release();
    } finally {
      this.rt.objc.objc_autoreleasePoolPop(pool);
    }
  }

  /**
   * Removes the item and releases what we hold. Also used when the
   * constructor fails halfway, so it checks what exists.
   */
  #release(): void {
    const { rt } = this;
    if (this.#item) {
      const status_bar = rt.send(rt.cls("NSStatusBar"), "systemStatusBar");
      rt.send(status_bar, "removeStatusItem:", this.#item);
      rt.send(this.#item, "release");
    }
    if (this.#menu) rt.send(this.#menu, "release");
    if (this.#target) {
      targets.delete(Number(this.#target));
      rt.send(this.#target, "release");
    }
    if (this.#now) rt.send(this.#now, "release");
    if (this.#mode) rt.send(this.#mode, "release");
  }

  /** Called by AppKit, inside {@link MacTray.#poll}, when the icon is clicked */
  onStatusItemClick(): void {
    const { rt } = this;
    const event = rt.send(app, "currentEvent");
    const type = Number(rt.sendTyped("u64", event, "type", []));
    const modifiers = Number(rt.sendTyped("u64", event, "modifierFlags", []));
    if (type === OTHER_MOUSE_UP) {
      defer(() => this.events.middleClick());
    } else if (
      type === RIGHT_MOUSE_UP ||
      modifiers & CONTROL_KEY ||
      !this.#state.clickable
    ) {
      this.#menu_wanted = true;
    } else {
      defer(() => this.events.click());
    }
  }

  /** Called by AppKit, while the menu is open, when an item is chosen */
  onMenuItemClick(item: Pointer): void {
    const tag = Number(this.rt.sendTyped("i64", item, "tag", []));
    const action = this.#actions.get(tag);
    if (action && !action.disabled && action.onclick) defer(action.onclick);
  }

  /** Hands AppKit's waiting events on, then opens the menu if it was asked for */
  #poll(): void {
    const { rt } = this;
    const pool = rt.objc.objc_autoreleasePoolPush();
    try {
      for (;;) {
        const event = rt.sendTyped(
          "ptr",
          app,
          "nextEventMatchingMask:untilDate:inMode:dequeue:",
          [
            ["u64", ANY_EVENT],
            ["ptr", this.#now],
            ["ptr", this.#mode],
            ["bool", true],
          ],
        ) as Id | null;
        if (!event) break;
        rt.send(app, "sendEvent:", event);
      }
      if (this.#menu_wanted) {
        this.#menu_wanted = false;
        this.#open_menu();
      }
    } finally {
      rt.objc.objc_autoreleasePoolPop(pool);
    }
  }

  #open_menu(): void {
    if (!this.#menu || this.#state.menu.length === 0) return;
    const { rt } = this;
    // With a menu attached, a click opens it instead of calling us. Attach
    // it just for this click, so that left-clicks still reach `onclick`.
    rt.send(this.#item, "setMenu:", this.#menu);
    rt.send(this.#button, "performClick:", null); // returns when the menu closes
    rt.send(this.#item, "setMenu:", null);
  }

  #show_image(image: TrayImage): void {
    const { rt } = this;
    const png = encodePng(image);
    const data = rt.sendTyped(
      "ptr",
      rt.cls("NSData"),
      "dataWithBytes:length:",
      [
        ["ptr", png],
        ["u64", png.length],
      ],
    ) as Id;
    const ns_image = rt.send(
      rt.send(rt.cls("NSImage"), "alloc"),
      "initWithData:",
      data,
    );
    if (!ns_image) throw new Error("macOS could not read the tray icon.");
    // NSSize is two doubles, which are passed like two separate doubles
    rt.sendTyped("void", ns_image, "setSize:", [
      ["f64", (ICON_HEIGHT * image.width) / image.height],
      ["f64", ICON_HEIGHT],
    ]);
    rt.send(this.#button, "setImage:", ns_image);
    rt.send(ns_image, "release");
  }

  #show_tooltip(): void {
    const text = this.#state.tooltip || this.#state.title;
    this.rt.send(this.#button, "setToolTip:", this.#string(text));
  }

  #build_menu(items: NumberedItem[]): Id {
    const { rt } = this;
    const menu = rt.send(
      rt.send(rt.cls("NSMenu"), "alloc"),
      "initWithTitle:",
      this.#string(""),
    )!;
    // otherwise AppKit decides itself which items are enabled
    rt.sendTyped("void", menu, "setAutoenablesItems:", [["bool", false]]);
    for (const { id, item, children } of items) {
      if (isSeparator(item)) {
        rt.send(
          menu,
          "addItem:",
          rt.send(rt.cls("NSMenuItem"), "separatorItem"),
        );
        continue;
      }
      const menu_item = rt.sendTyped(
        "ptr",
        rt.send(rt.cls("NSMenuItem"), "alloc"),
        "initWithTitle:action:keyEquivalent:",
        [
          ["ptr", this.#string(item.label)],
          ["ptr", rt.sel("menuItemClicked:")],
          ["ptr", this.#string("")],
        ],
      ) as Id;
      rt.send(menu_item, "setTarget:", this.#target);
      rt.sendTyped("void", menu_item, "setTag:", [["i64", id]]);
      rt.sendTyped("void", menu_item, "setEnabled:", [
        ["bool", !item.disabled],
      ]);
      if (item.checked !== undefined)
        rt.sendTyped("void", menu_item, "setState:", [
          ["i64", item.checked ? CHECKED : UNCHECKED],
        ]);
      if (children.length > 0) {
        const submenu = this.#build_menu(children);
        rt.send(menu_item, "setSubmenu:", submenu);
        rt.send(submenu, "release"); // the item keeps it
      }
      rt.send(menu, "addItem:", menu_item);
      rt.send(menu_item, "release"); // the menu keeps it
    }
    return menu;
  }

  /** An autoreleased NSString */
  #string(text: string): Id {
    return this.rt.sendTyped(
      "ptr",
      this.rt.cls("NSString"),
      "stringWithUTF8String:",
      [["ptr", Buffer.from(`${text}\0`)]],
    ) as Id;
  }
}

/** Runs app code after AppKit's event is handled */
function defer(fn: () => void): void {
  setTimeout(fn, 0);
}
