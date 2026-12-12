<script lang="ts">
  import type { ImageFit, RgbaImage } from "../../src/lib/types.ts";

  let {
    image,
    width,
    height,
    fit,
    graphics,
    grow,
    cover = false,
  }: {
    image: RgbaImage;
    width?: number;
    height?: number;
    fit?: ImageFit;
    graphics?: boolean;
    grow?: boolean;
    /** Show a box on top of the image */
    cover?: boolean;
  } = $props();
</script>

<box height="100%">
  <bitmap src={image} {width} {height} {fit} {graphics} {grow} />
  <txt>below</txt>
  {#if cover}
    <box position="absolute" top={0} left={1} width={3} height={1} bg="blue"
      ><txt>hi</txt></box
    >
  {/if}
</box>
