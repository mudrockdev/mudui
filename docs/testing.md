# Testing

`mudui/testing` renders components into a virtual terminal, through the same custom renderer, layout and painting code that runs in a real terminal:

```ts
import { expect, test } from "bun:test";
import { renderTest } from "mudui/testing";
import Counter from "./Counter.svelte";

test("increments", () => {
  const t = renderTest(Counter, { width: 40, height: 6 });
  expect(t.frame()).toContain("Count: 0");

  t.press("Enter"); // keys: 'Tab', 'shift+Tab', 'ctrl+c', 'ArrowUp', ...
  expect(t.frame()).toContain("Count: 1");

  t.clickText("Increment");
  expect(t.frame()).toContain("Count: 2");
  t.unmount();
});
```

The harness also has `type(text)`, `paste(text)`, `click(x, y)`, `wheel(x, y, dir)`, `resize(w, h)`, `find(text)`, `focused()` and `screen()` (cells with styles, e.g. `screen().styleAt(x, y).bold`).

Run tests with `bun test`.
