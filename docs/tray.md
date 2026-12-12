# System tray

`mudui/tray` shows an icon in the system tray: the notification area on Windows, the menu bar on macOS and the panel on Linux desktops. The icon can have a tooltip, react to clicks and open a menu. The `Tray` component shows it while it is mounted:

```svelte
<script lang="ts">
  import { useApp } from "mudui";
  import { Tray } from "mudui/tray";

  const app = useApp();
  let paused = $state(false);
</script>

<Tray
  icon="assets/icon.png"
  tooltip={paused ? "Paused" : "Running"}
  onclick={() => (paused = !paused)}
  menu={[
    { label: "Paused", checked: paused, onclick: () => (paused = !paused) },
    { separator: true },
    { label: "Quit", onclick: () => app.exit() },
  ]}
/>
```

Outside components, `createTray(options)` does the same and returns a handle with `update(changes)` and `close()`.

- The icon can be a path to a PNG file, PNG bytes, or raw RGBA pixels (`{ width, height, pixels }`). 32×32 or 64×64 is a good size.
- Right-click opens the menu. Left-click calls `onclick`, or opens the menu when there is no `onclick`. Menu items can be `disabled`, `checked`, or have their own `items`.
- On Windows and macOS, the terminal UI pauses while the tray menu is open, because the system holds the JavaScript thread until the menu closes. Middle clicks (`onmiddleclick`) don't reach the app on every desktop.
- Clicking the icon can't bring the terminal window to the front, since the terminal app owns the window. The tray is for status and quick actions.
- **Linux** needs a desktop with a StatusNotifierItem tray: KDE Plasma, COSMIC, XFCE, Cinnamon, LXQt and most others. GNOME needs the "AppIndicator and KStatusNotifierItem Support" extension.
- Over SSH or without a desktop session there is no tray: `createTray` rejects, and the component calls `onerror`.
- There are no dependencies. It talks D-Bus on Linux and calls the system libraries through `bun:ffi` on Windows and macOS. Only the code for the current platform is loaded, and only once a tray is created.
