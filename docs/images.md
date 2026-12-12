# Images

The `Image` component shows a picture. `src` can be a file path, an `http(s)` or `file` URL, the bytes of an image file, or raw pixels:

```svelte
<script lang="ts">
  import { Image } from "mudui";
</script>

<Image src="assets/photo.jpg" width={40} alt="A photo" />
```

- Files are read with `loadImage()`, which uses `Bun.Image`: PNG, JPEG, WebP, BMP and GIF (the first frame), plus HEIC, AVIF and TIFF on macOS and Windows (Linux has no system decoder for them). `tests/fixtures/images/` has a sample in every format to try. Images larger than `maxSize` (default 2048 pixels) are scaled down while loading. The `alt` text shows while the file loads, and stays if it can't be read (`onerror` tells you why).
- Without `width` or `height` an image takes its own size in cells, at most the available width. With one of them, the other follows the aspect ratio. With `grow`, it fits into the free space. Unlike other elements, images don't stretch across their parent's cross axis; set `alignSelf="stretch"` if you want that.
- `fit` is `contain` (default: as large as fits), `cover` (fills the box and cuts off the edges) or `fill` (stretched).
- Under the hood, `Image` renders a `<bitmap src={pixels}>`, where `pixels` is `{ width, height, pixels }` with 4 bytes (RGBA) per pixel. You can draw your own pixels the same way. Pass a new object to show new pixels: scaled copies are cached by object.

**How images are drawn.** Every image is first painted into the cells with half blocks (`▀`): each cell shows two pixels, one in the foreground color and one in the background. That works in any terminal with colors, and in tests, inline apps and over SSH. On top of that, terminals with a graphics protocol show real pixels:

| Protocol | Terminals                                        |
| -------- | ------------------------------------------------ |
| kitty    | kitty, Ghostty                                   |
| iTerm2   | iTerm2, WezTerm                                  |
| sixel    | foot, Windows Terminal, Konsole, mlterm, Contour |
| blocks   | everything else, and inside tmux or GNU screen   |

- The protocol is picked from the environment. `MUDUI_IMAGES=kitty|sixel|iterm|blocks` overrides it, and so does `render(App, { images: "blocks" })`. `app.imageProtocol` says which one is in use.
- The app asks the terminal for its cell size in pixels (`CSI 16 t`), so images keep their shape and sixel images get the exact size. Sixel waits for the answer and uses half blocks until then.
- When something is drawn over an image, such as a modal or a toast, the image falls back to half blocks until it is uncovered again. `graphics={false}` keeps an image in half blocks.
- Sixel and iTerm2 images never use the last row of the screen, because drawing there would scroll the terminal. Sixel data is not compressed, and a sixel image always has the full pixel size of its cells, so animations are much heavier there than with kitty.
