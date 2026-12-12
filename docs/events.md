# Events and focus

Event attributes work like in the DOM, with DOM-like event objects that bubble up the tree:

| Event                                          | Object                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `onkeydown`                                    | `KeyEvent`: `key` (`'a'`, `'Enter'`, `'ArrowUp'`, …), `ctrl`, `alt`, `shift`, `is('ctrl+s')`, `printable`    |
| `onclick`, `onmousedown`, `onmouseup`          | `MouseEvent`: `x`, `y`, `localX`, `localY`, `button`                                                         |
| `onwheel`                                      | `WheelEvent`: `deltaY`                                                                                       |
| `onpaste`                                      | `PasteEvent`: `text` (bracketed paste)                                                                       |
| `onfocus`, `onblur`, `onfocusin`, `onfocusout` | `FocusEvent`                                                                                                 |
| `onlayout`                                     | `LayoutEvent`: `width`, `height`, `contentWidth`, `contentHeight`, fired when the element's geometry changes |

Every event has `stopPropagation()` and `preventDefault()`.

- Keys go to the focused element and bubble up. `focusable` elements take focus with Tab / Shift+Tab, or when clicked.
- `autofocus` focuses an element when it first appears. `disabled` removes it from the tab order.
- `trapfocus` keeps focus inside an element while it is rendered (used by `Modal`). When the trap goes away, focus returns to where it was.
- If the focused element is removed, focus goes back to the previously focused element.
- After bubbling, keys go to global handlers registered with `useInput`, most recent first. Unless prevented, Tab moves focus and ctrl+c exits.

Use `bind:this` to get at an element: it binds the `TElement` (e.g. to pass it to `app.focus()`), and resets to `null` when the element is removed. `{@attach}` works too. Other `bind:` directives on elements, transitions and `animate:` aren't available under a custom renderer (a Svelte restriction). Use component props for those (`bind:value` on `TextInput` works fine).
