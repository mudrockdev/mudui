<!--
  @component
  Shows an icon in the system tray while the component is mounted, using
  `createTray`. It draws nothing in the terminal. Props are applied as they
  change, including changes deep inside a `$state` menu.

  ```svelte
  <Tray
    icon="assets/icon.png"
    tooltip={`${done} of ${total} done`}
    onclick={() => (paused = !paused)}
    menu={[
      { label: "Paused", checked: paused, onclick: () => (paused = !paused) },
      { separator: true },
      { label: "Quit", onclick: () => app.exit() },
    ]}
  />
  ```
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { copyMenu } from "./menu.js";
  import { createTray } from "./tray.js";
  import type {
    TrayHandle,
    TrayIcon,
    TrayMenuItem,
    TrayOptions,
  } from "./types.js";

  let {
    icon,
    tooltip,
    title,
    menu,
    onclick,
    onmiddleclick,
    onerror,
  }: {
    /** The icon: a path to a PNG file, PNG bytes, or raw pixels (see `TrayIcon`) */
    icon: TrayIcon;
    /** Text shown when the pointer rests on the icon (default: no tooltip) */
    tooltip?: string;
    /** The name of the app, shown by Linux desktops (default: the program's name) */
    title?: string;
    /** The menu that opens on right-click. Without `onclick`, left-click opens it too. */
    menu?: TrayMenuItem[];
    /** Called when the icon is clicked with the left (primary) button */
    onclick?: () => void;
    /** Called when the icon is clicked with the middle button (not on every desktop) */
    onmiddleclick?: () => void;
    /**
     * Called when the tray can't be shown or updated, such as on a desktop
     * without a tray or with a missing icon file. Default: the error is
     * ignored, since printing it would garble the terminal UI.
     */
    onerror?: (error: Error) => void;
  } = $props();

  let tray = $state.raw<TrayHandle | null>(null);

  function report(error: unknown) {
    onerror?.(error instanceof Error ? error : new Error(String(error)));
  }

  /** The current options. Reading the whole menu makes effects track it. */
  function options(): TrayOptions {
    return {
      icon,
      tooltip,
      title,
      menu: copyMenu(menu),
      onclick,
      onmiddleclick,
    };
  }

  // create the tray once, and remove it when the component is destroyed
  $effect(() => {
    let created: TrayHandle | null = null;
    let destroyed = false;
    untrack(() => {
      try {
        return createTray(options());
      } catch (error) {
        return Promise.reject(error);
      }
    }).then((handle) => {
      if (destroyed) return handle.close();
      created = handle;
      tray = handle;
    }, report);
    return () => {
      destroyed = true;
      created?.close();
      tray = null;
    };
  });

  // apply prop changes; this also catches changes made while it was being created
  $effect(() => {
    let current: TrayOptions;
    try {
      current = options();
    } catch (error) {
      return report(error);
    }
    tray?.update(current).catch(report);
  });
</script>
