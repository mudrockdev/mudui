/**
 * System tray icons for mudui apps: the notification area on Windows, the
 * menu bar on macOS and the panel on Linux desktops. An icon can show a
 * tooltip, react to clicks and open a menu.
 *
 * In a component, use {@link Tray}. It shows the icon while it is mounted:
 *
 * ```svelte
 * <script lang="ts">
 *   import { useApp } from "mudui";
 *   import { Tray } from "mudui/tray";
 *
 *   const app = useApp();
 *   let paused = $state(false);
 * </script>
 *
 * <Tray
 *   icon="assets/icon.png"
 *   tooltip={paused ? "Paused" : "Running"}
 *   menu={[
 *     { label: "Paused", checked: paused, onclick: () => (paused = !paused) },
 *     { separator: true },
 *     { label: "Quit", onclick: () => app.exit() },
 *   ]}
 * />
 * ```
 *
 * Anywhere else, use {@link createTray}, which returns a handle to update
 * and close the icon.
 *
 * Gotchas:
 *
 * - Clicking the icon can't bring the terminal window to the front: the
 *   terminal app owns its window, not your program. Use the tray for status
 *   and quick actions.
 * - Linux needs a desktop with a StatusNotifierItem tray: KDE Plasma,
 *   COSMIC, XFCE, Cinnamon, LXQt and most others do. GNOME needs the
 *   "AppIndicator and KStatusNotifierItem Support" extension.
 * - On Windows and macOS, the terminal UI pauses while the tray menu is
 *   open: the system holds the JavaScript thread until the menu closes.
 * - Over SSH, or without a desktop session, there is no tray and
 *   {@link createTray} rejects.
 *
 * Nothing is loaded until a tray is created, and only the code for the
 * current platform: D-Bus on Linux, `bun:ffi` with Win32 on Windows and with
 * AppKit on macOS. There are no dependencies.
 *
 * @module mudui/tray
 */
export { createTray } from "./tray.js";
export { default as Tray } from "./Tray.svelte";
export type {
  TrayHandle,
  TrayIcon,
  TrayImage,
  TrayMenuAction,
  TrayMenuItem,
  TrayMenuSeparator,
  TrayOptions,
} from "./types.js";
