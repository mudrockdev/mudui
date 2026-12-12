# Primitives

Everything is built from three elements:

| Element    | What it is                                                                                            |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| `<box>`    | A flex container (a column by default). Holds boxes, `<txt>` and loose text.                          |
| `<txt>`    | A block of wrapping text. Nested `<txt>` elements are inline, which is how you style parts of a line. |
| `<bitmap>` | An image from raw pixels (`src`, `fit`). See [Images](images.md).                                     |

```svelte
<box row gap={1} padding="0 1" border="round" title="Status" borderColor="gray">
  <txt bold>CPU</txt>
  <box grow={1}></box>
  <txt color={load > 0.8 ? "red" : "green"}>{Math.round(load * 100)}%</txt>
</box>
```

Attribute names are case- and dash-insensitive (`paddingX`, `padding-x`, `paddingx`). You can also use a CSS-like `style` string: `style="border: round; padding: 0 1"`. Attributes win over `style`.

**Layout**: `direction` (`row` | `column`), `row` (shorthand), `gap`, `padding` (`1`, `"1 2"`, `"1 2 3 4"`), `paddingX/Y/Top/Right/Bottom/Left`, `margin*` (same forms), `width`/`height` and their `min`/`max` variants (cells, `"50%"` or `"auto"`), `grow`, `shrink`, `align` (cross axis: `start` | `center` | `end` | `stretch`), `alignSelf`, `justify` (`start` | `center` | `end` | `between` | `around` | `evenly`), `position="absolute"` with `top`/`right`/`bottom`/`left`, `scrollX`/`scrollY`, and `hidden`.

**Decoration**: `border` (`single` | `round` | `double` | `bold` | `dashed` | `ascii`), `borderColor`, `borderDim`, `borderTop`/`Right`/`Bottom`/`Left={false}`, `title`, `titleAlign`, `bg`.

**Text**: `color`, `bg`, `bold`, `dim`, `italic`, `underline`, `inverse`, `strike`. On `<box>`, these are inherited by the text inside. `<txt>` also takes `wrap` (`wrap` | `truncate` | `truncate-start` | `truncate-middle` | `none`), `textAlign`, and `fill`, a string repeated to fill the rest of each line (e.g. `<txt fill="─">`).

**Colors**: names (`red`, `brightBlue`, `gray`), `#rgb`, `#rrggbb`, `rgb(r,g,b)`, 256-color indices, or `default`. Truecolor is downgraded automatically when the terminal doesn't support it, and `NO_COLOR` is respected.

Template text follows HTML whitespace rules: a line break plus indentation in your markup counts as a single space, so formatters like Prettier can rewrap components safely. For a real line break, use an expression: `{'first\nsecond'}`.

Some defaults are tuned for terminals. Children in a column don't shrink (they overflow and are clipped). In a row they shrink, which wraps their text, unless they have a fixed `width`.

A box with `scrollY` (or `scrollX`) that also has `grow` is a viewport: along its parent's main axis it takes its size from the free space, not from its content. That is how scrolling components fill a sized parent (`<ScrollView grow={1}>`, `<LogView grow={1}>`) without pushing what comes after them off screen.
