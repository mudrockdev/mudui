<script lang="ts">
  import type { Camera, Scene } from "three";
  import ThreeView from "../../src/lib/three/ThreeView.svelte";
  import type { ThreeViewStats, Upscaler } from "../../src/lib/three/types.ts";

  let {
    scene,
    camera,
    paused = true,
    frameGeneration = false,
    gpu = true,
    renderScale = 1,
    upscaler = "fsr",
    onframe,
    onstats,
  }: {
    scene: Scene;
    camera: Camera;
    paused?: boolean;
    frameGeneration?: boolean;
    gpu?: boolean;
    renderScale?: number;
    upscaler?: Upscaler;
    onframe?: (delta: number) => void;
    onstats?: (stats: ThreeViewStats) => void;
  } = $props();
</script>

<box height="100%">
  <ThreeView
    {scene}
    {camera}
    {paused}
    {frameGeneration}
    {gpu}
    {renderScale}
    {upscaler}
    {onframe}
    {onstats}
    width={8}
    height={4}
    fps={1000}
  />
  <txt>under</txt>
</box>
