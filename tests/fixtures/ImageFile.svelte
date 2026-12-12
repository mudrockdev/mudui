<script lang="ts">
  import Image from "../../src/lib/components/Image.svelte";
  import type { ImageSource } from "../../src/lib/load-image.ts";

  let { src, width }: { src: ImageSource; width?: number } = $props();
  let status = $state("loading");
</script>

<box>
  <Image
    {src}
    {width}
    alt="[photo]"
    onload={() => (status = "loaded")}
    onerror={(error) => (status = error.message)}
  />
  <txt>{status}</txt>
</box>
