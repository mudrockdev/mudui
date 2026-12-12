<!--
  @component
  Shows an image: a file path, a URL, the bytes of an image file, or raw
  pixels. Files are read with `loadImage()`; until then (or if that fails)
  the `alt` text is shown.

  In terminals with a graphics protocol (kitty, Ghostty, WezTerm, iTerm2,
  foot, Windows Terminal, Konsole, …) the image is shown with real pixels.
  Elsewhere it is drawn with half-block characters, two pixels per cell.

  Without `width` or `height` the image takes its own size in cells, at
  most the available width. With one of them, the other follows the
  image's aspect ratio.

  ```svelte
  <Image src="assets/photo.jpg" width={40} alt="A photo" />
  ```
-->
<script lang="ts">
  import { loadImage, type ImageSource } from "../load-image.js";
  import { isRgbaImage } from "../renderer/image.js";
  import type { BitmapAttributes, RgbaImage } from "../types.js";

  let {
    src,
    alt = "",
    maxSize,
    onload,
    onerror,
    children: _children,
    ...rest
  }: Omit<BitmapAttributes, "src"> & {
    /** A file path, an `http(s)` or `file` URL, image file bytes, or raw pixels */
    src: ImageSource;
    /** Shown while the image loads, and if it can't be read (default: nothing) */
    alt?: string;
    /** Larger images are scaled down to this width or height while loading (default 2048) */
    maxSize?: number;
    /** Called with the pixels once the image is loaded */
    onload?: (image: RgbaImage) => void;
    /** Called when the image can't be read. Default: the `alt` text stays. */
    onerror?: (error: Error) => void;
  } = $props();

  let image = $state.raw<RgbaImage | null>(null);

  $effect(() => {
    if (isRgbaImage(src)) {
      image = src;
      return;
    }
    // the previous image stays until the new one is ready
    let current = true;
    loadImage(src, { maxSize }).then(
      (loaded) => {
        if (!current) return;
        image = loaded;
        onload?.(loaded);
      },
      (error: unknown) => {
        if (!current) return;
        image = null;
        onerror?.(error instanceof Error ? error : new Error(String(error)));
      },
    );
    return () => {
      current = false;
    };
  });
</script>

{#if image}
  <bitmap src={image} {...rest} />
{:else}
  <box {...rest}><txt dim wrap="truncate">{alt}</txt></box>
{/if}
