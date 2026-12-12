/**
 * The Windows tray: a notification area icon made with `Shell_NotifyIconW`,
 * called through `bun:ffi`.
 *
 * The shell reports clicks as messages to a window, so we create a hidden
 * window and check its messages on a timer. Its messages are only delivered
 * to the thread that made it, which is the JavaScript thread here.
 *
 * Struct layouts are for 64-bit Windows, the only Windows that Bun runs on.
 */
import { dlopen, JSCallback, ptr, type Pointer } from "bun:ffi";
import { isSeparator, numberMenu, type NumberedItem } from "./menu.js";
import type { TrayBackend, TrayEvents, TrayImage, TrayState } from "./types.js";

// Messages
const WM_NULL = 0x0000;
const WM_LBUTTONUP = 0x0202;
const WM_RBUTTONUP = 0x0205;
const WM_MBUTTONUP = 0x0208;
/** The message the shell sends us about the icon: WM_APP + 1 */
const WM_TRAY = 0x8001;

// Shell_NotifyIconW
const NIM_ADD = 0;
const NIM_MODIFY = 1;
const NIM_DELETE = 2;
const NIF_MESSAGE = 0x1;
const NIF_ICON = 0x2;
const NIF_TIP = 0x4;
/** sizeof(NOTIFYICONDATAW) */
const NOTIFYICONDATA_SIZE = 976;
/** szTip holds 128 UTF-16 code units, including the closing nul */
const TOOLTIP_LENGTH = 127;

// Menus
const MF_STRING = 0x0;
const MF_GRAYED = 0x1;
const MF_CHECKED = 0x8;
const MF_POPUP = 0x10;
const MF_SEPARATOR = 0x800;
const TPM_RIGHTBUTTON = 0x2;
const TPM_NONOTIFY = 0x80;
const TPM_RETURNCMD = 0x100;

const PM_REMOVE = 0x1;
const MSGFLT_ALLOW = 1;
/** How often to check for clicks, in milliseconds */
const POLL_INTERVAL = 50;

let libraries: ReturnType<typeof load> | null = null;

function load() {
  const user32 = dlopen("user32.dll", {
    RegisterClassExW: { args: ["ptr"], returns: "u16" },
    UnregisterClassW: { args: ["ptr", "ptr"], returns: "i32" },
    CreateWindowExW: {
      args: [
        "u32", // dwExStyle
        "ptr", // lpClassName
        "ptr", // lpWindowName
        "u32", // dwStyle
        "i32", // X
        "i32", // Y
        "i32", // nWidth
        "i32", // nHeight
        "ptr", // hWndParent
        "ptr", // hMenu
        "ptr", // hInstance
        "ptr", // lpParam
      ],
      returns: "ptr",
    },
    DestroyWindow: { args: ["ptr"], returns: "i32" },
    DefWindowProcW: { args: ["ptr", "u32", "u64", "i64"], returns: "i64" },
    PeekMessageW: { args: ["ptr", "ptr", "u32", "u32", "u32"], returns: "i32" },
    TranslateMessage: { args: ["ptr"], returns: "i32" },
    DispatchMessageW: { args: ["ptr"], returns: "i64" },
    PostMessageW: { args: ["ptr", "u32", "u64", "i64"], returns: "i32" },
    RegisterWindowMessageW: { args: ["ptr"], returns: "u32" },
    ChangeWindowMessageFilterEx: {
      args: ["ptr", "u32", "u32", "ptr"],
      returns: "i32",
    },
    CreatePopupMenu: { args: [], returns: "ptr" },
    AppendMenuW: { args: ["ptr", "u32", "u64", "ptr"], returns: "i32" },
    TrackPopupMenu: {
      args: ["ptr", "u32", "i32", "i32", "i32", "ptr", "ptr"],
      returns: "i32",
    },
    DestroyMenu: { args: ["ptr"], returns: "i32" },
    SetForegroundWindow: { args: ["ptr"], returns: "i32" },
    GetCursorPos: { args: ["ptr"], returns: "i32" },
    CreateIcon: {
      args: ["ptr", "i32", "i32", "u8", "u8", "ptr", "ptr"],
      returns: "ptr",
    },
    DestroyIcon: { args: ["ptr"], returns: "i32" },
  });
  const shell32 = dlopen("shell32.dll", {
    Shell_NotifyIconW: { args: ["u32", "ptr"], returns: "i32" },
  });
  const kernel32 = dlopen("kernel32.dll", {
    GetModuleHandleW: { args: ["ptr"], returns: "ptr" },
  });
  return {
    user32: user32.symbols,
    shell32: shell32.symbols,
    kernel32: kernel32.symbols,
  };
}

/** Tells the window classes of several trays apart */
let trays_created = 0;

export async function createWindowsTray(
  state: TrayState,
  events: TrayEvents,
): Promise<TrayBackend> {
  libraries ??= load();
  return new WindowsTray(libraries, state, events);
}

class WindowsTray implements TrayBackend {
  #state: TrayState;
  #window_procedure: JSCallback;
  #class_name: Buffer;
  #instance: Pointer | null;
  #window: Pointer;
  #icon: Pointer | null = null;
  #data = new Uint8Array(NOTIFYICONDATA_SIZE);
  #message = new Uint8Array(48); // MSG
  #timer: ReturnType<typeof setInterval>;
  /** Sent to every window when Explorer (and the taskbar) restarts */
  #taskbar_created: number;
  #menu_wanted = false;
  #closed = false;

  constructor(
    readonly win: NonNullable<typeof libraries>,
    state: TrayState,
    readonly events: TrayEvents,
  ) {
    const { user32, kernel32 } = win;
    this.#state = state;
    this.#instance = kernel32.GetModuleHandleW(null) as Pointer | null;
    this.#taskbar_created = user32.RegisterWindowMessageW(
      wide("TaskbarCreated"),
    );

    this.#window_procedure = new JSCallback(
      (
        window: Pointer,
        message: number,
        wparam: bigint | number,
        lparam: bigint | number,
      ) => this.#on_message(window, message, wparam, lparam),
      { args: ["ptr", "u32", "u64", "i64"], returns: "i64" },
    );

    // the class name must stay in memory while the class is registered
    this.#class_name = wide(`mudui-tray-${process.pid}-${++trays_created}`);
    const window_class = new Uint8Array(80); // WNDCLASSEXW
    const view = new DataView(window_class.buffer);
    view.setUint32(0, window_class.length, true); // cbSize
    setPointer(view, 8, this.#window_procedure.ptr); // lpfnWndProc
    setPointer(view, 24, this.#instance); // hInstance
    setPointer(view, 64, ptr(this.#class_name)); // lpszClassName
    if (!user32.RegisterClassExW(window_class)) {
      this.#window_procedure.close();
      throw new Error(
        "Could not create the tray icon (RegisterClassExW failed).",
      );
    }

    // a normal window that is never shown: message-only windows would miss
    // the TaskbarCreated broadcast
    const window = user32.CreateWindowExW(
      0,
      this.#class_name,
      this.#class_name,
      0,
      0,
      0,
      0,
      0,
      null,
      null,
      this.#instance,
      null,
    ) as Pointer | null;
    if (!window) {
      user32.UnregisterClassW(this.#class_name, this.#instance);
      this.#window_procedure.close();
      throw new Error(
        "Could not create the tray icon (CreateWindowExW failed).",
      );
    }
    this.#window = window;
    // Windows blocks this broadcast to apps run as administrator unless
    // they allow it, and without it the icon is lost when Explorer restarts
    user32.ChangeWindowMessageFilterEx(
      window,
      this.#taskbar_created,
      MSGFLT_ALLOW,
      null,
    );

    try {
      this.#icon = this.#create_icon(state.image);
    } catch (error) {
      this.#destroy();
      throw error;
    }
    this.#fill_data();
    // This can fail while Windows is still logging in, or when Explorer is
    // not running. Either way, Explorer sends TaskbarCreated once its
    // taskbar is up, and we add the icon then.
    win.shell32.Shell_NotifyIconW(NIM_ADD, this.#data);

    this.#timer = setInterval(() => this.#poll(), POLL_INTERVAL);
  }

  update(state: TrayState): void {
    if (this.#closed) return;
    const old_icon = state.image !== this.#state.image ? this.#icon : null;
    if (old_icon) this.#icon = this.#create_icon(state.image);
    this.#state = state;
    this.#fill_data();
    this.win.shell32.Shell_NotifyIconW(NIM_MODIFY, this.#data);
    // the shell keeps its own copy of the icon
    if (old_icon) this.win.user32.DestroyIcon(old_icon);
    // the menu is built when it opens, so it is always up to date
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#timer);
    this.win.shell32.Shell_NotifyIconW(NIM_DELETE, this.#data);
    this.#destroy();
  }

  #destroy(): void {
    const { user32 } = this.win;
    user32.DestroyWindow(this.#window);
    user32.UnregisterClassW(this.#class_name, this.#instance);
    if (this.#icon) user32.DestroyIcon(this.#icon);
    this.#window_procedure.close();
  }

  /** Fills in NOTIFYICONDATAW from the current state */
  #fill_data(): void {
    const data = this.#data;
    data.fill(0);
    const view = new DataView(data.buffer);
    view.setUint32(0, NOTIFYICONDATA_SIZE, true); // cbSize
    setPointer(view, 8, this.#window); // hWnd
    view.setUint32(16, 1, true); // uID: our only icon on this window
    view.setUint32(20, NIF_MESSAGE | NIF_ICON | NIF_TIP, true); // uFlags
    view.setUint32(24, WM_TRAY, true); // uCallbackMessage
    setPointer(view, 32, this.#icon); // hIcon
    // szTip: shows the title when there is no tooltip, like Linux does
    const tooltip = (this.#state.tooltip || this.#state.title).slice(
      0,
      TOOLTIP_LENGTH,
    );
    data.set(Buffer.from(tooltip, "utf16le"), 40);
  }

  #create_icon(image: TrayImage): Pointer {
    const { width, height, pixels } = image;
    // Windows wants blue, green, red, alpha
    const colour = new Uint8Array(pixels.length);
    for (let i = 0; i < pixels.length; i += 4) {
      colour[i] = pixels[i + 2]!;
      colour[i + 1] = pixels[i + 1]!;
      colour[i + 2] = pixels[i]!;
      colour[i + 3] = pixels[i + 3]!;
    }
    // The 1-bit mask is unused with an alpha channel, but must be there.
    // Its rows are padded to 16 bits.
    const mask = new Uint8Array(Math.ceil(width / 16) * 2 * height);
    const icon = this.win.user32.CreateIcon(
      this.#instance,
      width,
      height,
      1,
      32,
      mask,
      colour,
    ) as Pointer | null;
    if (!icon)
      throw new Error(
        "Could not create the tray icon image (CreateIcon failed).",
      );
    return icon;
  }

  /** Handles the window's messages until none are left */
  #poll(): void {
    const { user32 } = this.win;
    while (user32.PeekMessageW(this.#message, this.#window, 0, 0, PM_REMOVE)) {
      user32.TranslateMessage(this.#message);
      user32.DispatchMessageW(this.#message);
    }
    // shown outside the window procedure: the menu waits for the user
    if (this.#menu_wanted) {
      this.#menu_wanted = false;
      this.#show_menu();
    }
  }

  #on_message(
    window: Pointer,
    message: number,
    wparam: bigint | number,
    lparam: bigint | number,
  ): bigint | number {
    if (message === WM_TRAY) {
      // without NOTIFYICON_VERSION_4, lParam is the mouse message
      const mouse = Number(BigInt.asUintN(16, BigInt(lparam)));
      if (mouse === WM_LBUTTONUP) {
        if (this.#state.clickable) defer(() => this.events.click());
        else this.#menu_wanted = true;
      } else if (mouse === WM_RBUTTONUP) {
        this.#menu_wanted = true;
      } else if (mouse === WM_MBUTTONUP) {
        defer(() => this.events.middleClick());
      }
      return 0;
    }
    if (message === this.#taskbar_created && !this.#closed) {
      // Explorer restarted and forgot our icon
      this.win.shell32.Shell_NotifyIconW(NIM_ADD, this.#data);
      return 0;
    }
    return this.win.user32.DefWindowProcW(window, message, wparam, lparam);
  }

  #show_menu(): void {
    const { user32 } = this.win;
    const { tree, actions } = numberMenu(this.#state.menu);
    if (tree.length === 0) return;

    const menu = this.#build_menu(tree);
    const point = new Int32Array(2); // POINT
    user32.GetCursorPos(point);
    // without this, the menu doesn't close when clicking elsewhere
    user32.SetForegroundWindow(this.#window);
    const chosen = user32.TrackPopupMenu(
      menu,
      TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY,
      point[0]!,
      point[1]!,
      0,
      this.#window,
      null,
    );
    // and without this, the next menu may close right away
    user32.PostMessageW(this.#window, WM_NULL, 0, 0);
    user32.DestroyMenu(menu); // destroys the submenus too

    const action = actions.get(chosen);
    if (action && !action.disabled && action.onclick) defer(action.onclick);
  }

  #build_menu(items: NumberedItem[]): Pointer {
    const { user32 } = this.win;
    const menu = user32.CreatePopupMenu() as Pointer;
    for (const { id, item, children } of items) {
      if (isSeparator(item)) {
        user32.AppendMenuW(menu, MF_SEPARATOR, 0, null);
        continue;
      }
      let flags = MF_STRING;
      if (item.disabled) flags |= MF_GRAYED;
      if (item.checked) flags |= MF_CHECKED;
      // "&" marks a keyboard shortcut in Windows menus: double it to show it
      const label = wide(item.label.replaceAll("&", "&&"));
      if (children.length > 0)
        user32.AppendMenuW(
          menu,
          flags | MF_POPUP,
          this.#build_menu(children),
          label,
        );
      else user32.AppendMenuW(menu, flags, id, label);
    }
    return menu;
  }
}

/** A nul-terminated UTF-16 string, which is what the `…W` functions take */
function wide(text: string): Buffer {
  return Buffer.from(`${text}\0`, "utf16le");
}

function setPointer(
  view: DataView,
  offset: number,
  pointer: Pointer | number | bigint | null,
): void {
  view.setBigUint64(offset, BigInt(pointer ?? 0), true);
}

/** Runs app code after the shell's message is handled */
function defer(fn: () => void): void {
  setTimeout(fn, 0);
}
