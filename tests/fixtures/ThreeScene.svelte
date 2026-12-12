<script lang="ts">
  import type { Camera, Scene } from "three";
  import ThreeView from "../../src/lib/three/ThreeView.svelte";

  let {
    scene,
    camera,
    paused = true,
    frameGeneration = false,
    onframe,
  }: {
    scene: Scene;
    camera: Camera;
    paused?: boolean;
    frameGeneration?: boolean;
    onframe?: (delta: number) => void;
  } = $props();
</script>

<box height="100%">
  <ThreeView
    {scene}
    {camera}
    {paused}
    {frameGeneration}
    {onframe}
    width={8}
    height={4}
    fps={1000}
  />
  <txt>under</txt>
</box>
