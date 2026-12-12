<!-- A ThreeView filling the terminal below a title line, set up by the `three` bench options. -->
<script lang="ts">
  import { getContext } from "svelte";
  import type { Bench } from "../bench.ts";
  import { ThreeView } from "../../src/lib/three/index.ts";
  import { createScene } from "../three-scene.ts";

  const { three } = getContext<Bench>("bench");
  const { scene, camera, animate } = createScene();
</script>

<box height="100%">
  <txt bold>3D</txt>
  <ThreeView
    {scene}
    {camera}
    fps={1000}
    renderer={three?.renderer}
    renderScale={three?.renderScale}
    upscaler={three?.upscaler}
    gpu={three?.gpu}
    frameGeneration={three?.frameGeneration}
    onstats={three?.onstats}
    grow
    onframe={(delta, time) => {
      animate(delta, time);
      three?.onframe?.();
    }}
  />
</box>
