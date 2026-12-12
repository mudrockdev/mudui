/**
 * An icon for the tray. One of:
 *
 * - a path to a PNG file, such as `"assets/icon.png"`
 * - the bytes of a PNG file, such as from `await Bun.file(path).bytes()`
 * - raw pixels, as a {@link TrayImage}
 *
 * Square icons look best. 32×32 or 64×64 pixels is a good size: the desktop
 * scales the icon down to fit the panel or menu bar.
 */
export type TrayIcon = string | Uint8Array | TrayImage;

/** Raw pixels for a tray icon. */
export interface TrayImage {
  /** Width in pixels */
  width: number;
  /** Height in pixels */
  height: number;
  /**
   * The pixels, row by row from the top left, 4 bytes each: red, green, blue
   * and alpha (0 is fully transparent). The length must be
   * `width * height * 4`.
   */
  pixels: Uint8Array;
}

/** An entry in the tray menu: a clickable item or a separator line. */
export type TrayMenuItem = TrayMenuAction | TrayMenuSeparator;

/** A clickable item in the tray menu. */
export interface TrayMenuAction {
  /** The text of the item */
  label: string;
  /** Called when the item is clicked */
  onclick?: () => void;
  /** Shows the item greyed out and ignores clicks on it (default: `false`) */
  disabled?: boolean;
  /**
   * Shows a check mark next to the item when `true`. Leave it `undefined`
   * for items that are not toggles. Clicking does not change it: set it
   * again from `onclick`.
   */
  checked?: boolean;
  /** Makes the item a submenu that opens these items */
  items?: TrayMenuItem[];
}

/** A line that separates groups of items in the tray menu. */
export interface TrayMenuSeparator {
  separator: true;
}

/** What {@link createTray} and {@link TrayHandle.update} accept. */
export interface TrayOptions {
  /** The icon shown in the tray. See {@link TrayIcon} for the formats. */
  icon: TrayIcon;
  /** Text shown when the pointer rests on the icon (default: no tooltip) */
  tooltip?: string;
  /**
   * The name of the app. Linux desktops show it in tray settings and use it
   * as the tooltip heading. Default: the name of the program.
   */
  title?: string;
  /**
   * The menu that opens on right-click. Default: no menu.
   *
   * Without `onclick`, a left-click opens the menu too.
   */
  menu?: TrayMenuItem[];
  /** Called when the icon is clicked with the left (primary) button */
  onclick?: () => void;
  /**
   * Called when the icon is clicked with the middle button. Not every Linux
   * desktop passes middle clicks on, and macOS may not either.
   */
  onmiddleclick?: () => void;
}

/** A tray icon created by {@link createTray}. */
export interface TrayHandle {
  /**
   * Changes some of the options. Options that are left out keep their
   * value; pass `undefined` explicitly to clear one, such as the tooltip.
   *
   * Resolves once the change is visible. Rejects if the new icon can't be
   * read, in which case the old icon stays.
   */
  update(changes: Partial<TrayOptions>): Promise<void>;
  /** Removes the icon from the tray. Calling it again does nothing. */
  close(): void;
  /** `true` after {@link TrayHandle.close} */
  readonly closed: boolean;
}

/**
 * Everything a platform backend needs to show the tray, already checked and
 * converted. Backends get a fresh object on every update.
 *
 * @internal
 */
export interface TrayState {
  image: TrayImage;
  tooltip: string;
  title: string;
  menu: TrayMenuItem[];
  /** Whether a left-click has its own handler, instead of opening the menu */
  clickable: boolean;
}

/**
 * The events a backend reports. They read the current options when called,
 * so backends never hold on to old handlers.
 *
 * @internal
 */
export interface TrayEvents {
  click(): void;
  middleClick(): void;
}

/**
 * One platform's way of showing a tray icon.
 *
 * @internal
 */
export interface TrayBackend {
  update(state: TrayState): void;
  close(): void;
}
