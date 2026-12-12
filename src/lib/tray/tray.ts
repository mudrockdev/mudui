import { basename, extname } from "path";
import { loadIcon } from "./icon.js";
import { copyMenu } from "./menu.js";
import type {
  TrayHandle,
  TrayBackend,
  TrayEvents,
  TrayImage,
  TrayOptions,
  TrayState,
} from "./types.js";

/**
 * Shows an icon in the system tray: the notification area on Windows, the
 * menu bar on macOS and the panel on Linux desktops.
 *
 * ```ts
 * import { createTray } from "mudui/tray";
 *
 * const tray = await createTray({
 *   icon: "assets/icon.png",
 *   tooltip: "Syncing…",
 *   onclick: () => console.log("clicked"),
 *   menu: [
 *     { label: "Pause", onclick: pause },
 *     { separator: true },
 *     { label: "Quit", onclick: () => app.exit() },
 *   ],
 * });
 *
 * await tray.update({ tooltip: "Up to date" });
 * tray.close();
 * ```
 *
 * The icon stays until {@link TrayHandle.close} is called or the process exits,
 * and it keeps the process running until then, like a timer would.
 *
 * Rejects when the platform has no tray or the icon can't be read. On
 * Linux, it needs a desktop with a StatusNotifierItem tray (KDE Plasma,
 * COSMIC, XFCE, Cinnamon and most others; GNOME needs the AppIndicator
 * extension). When no tray host is running yet, the icon appears once one
 * starts.
 */
export async function createTray(options: TrayOptions): Promise<TrayHandle> {
  let current: TrayOptions = { ...options };
  let state = toState(current, await loadIcon(current.icon));
  const events: TrayEvents = {
    click: () => current.onclick?.(),
    middleClick: () => current.onmiddleclick?.(),
  };
  const backend = await createBackend(state, events);

  let closed = false;
  // updates wait for each other, so that a slow icon load can't land late
  let queue: Promise<void> = Promise.resolve();

  const close = () => {
    if (closed) return;
    closed = true;
    process.off("exit", close);
    backend.close();
  };
  // on Windows, an icon that is not removed stays until the mouse passes over it
  process.on("exit", close);

  return {
    get closed() {
      return closed;
    },
    close,
    update(changes) {
      const next = queue.then(async () => {
        if (closed) return;
        const merged: TrayOptions = { ...current, ...changes };
        if (merged.icon === undefined) merged.icon = current.icon;
        const image =
          merged.icon === current.icon
            ? state.image
            : await loadIcon(merged.icon);
        if (closed) return;
        current = merged;
        state = toState(merged, image);
        backend.update(state);
      });
      queue = next.catch(() => {});
      return next;
    },
  };
}

function toState(options: TrayOptions, image: TrayImage): TrayState {
  return {
    image,
    tooltip: options.tooltip ?? "",
    title: options.title ?? programName(),
    menu: copyMenu(options.menu),
    clickable: options.onclick !== undefined,
  };
}

/** The executable's name, or the script's name when run by Bun */
function programName(): string {
  const executable = basename(process.execPath, extname(process.execPath));
  if (executable !== "bun" || !process.argv[1]) return executable;
  return basename(process.argv[1], extname(process.argv[1]));
}

async function createBackend(
  state: TrayState,
  events: TrayEvents,
): Promise<TrayBackend> {
  switch (process.platform) {
    case "linux":
    case "freebsd":
    case "openbsd": {
      const { createLinuxTray } = await import("./linux/tray.js");
      return createLinuxTray(state, events);
    }
    case "win32": {
      const { createWindowsTray } = await import("./windows.js");
      return createWindowsTray(state, events);
    }
    case "darwin": {
      const { createMacTray } = await import("./macos.js");
      return createMacTray(state, events);
    }
    default:
      throw new Error(
        `System tray icons are not supported on ${process.platform}. mudui supports them on Linux, Windows and macOS.`,
      );
  }
}
