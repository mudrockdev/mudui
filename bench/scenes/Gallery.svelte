<!-- A picture viewer: each tick shows the next picture, as large as fits below a title line. -->
<script lang="ts">
  import { getContext } from "svelte";
  import type { Bench } from "../bench.ts";

  const bench = getContext<Bench>("bench");
  const pictures = bench.images ?? [];
  let index = $state(0);

  bench.tick = () => (index = (index + 1) % pictures.length);
</script>

<box height="100%">
  <txt bold>Picture {index + 1} of {pictures.length}</txt>
  <bitmap src={pictures[index]} grow={1} alignSelf="stretch"></bitmap>
</box>
