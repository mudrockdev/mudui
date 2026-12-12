<script lang="ts">
  import { Image, KeyHints, useApp, useInput, type RgbaImage } from "mudui";
  import { ThreeView, type ThreeViewStats, type Upscaler } from "mudui/three";
  import { createScene } from "./scene.ts";

  interface Picture {
    /** Shown above the image */
    name: string;
    /** A file path or pixels */
    src: string | RgbaImage;
  }

  let { images }: { images: Picture[] } = $props();

  const app = useApp();
  const { scene, camera, animate } = createScene();

  const SCALES = [1, 0.75, 0.5, 0.25];
  /** The upscalers the u key steps through: "fsr" is FSR 3 where it can run */
  const UPSCALERS: Upscaler[] = ["fsr", "fsr1", "bilinear"];
  /** The frame rates the r key steps through; Infinity is no limit */
  const FRAME_RATES = [30, 60, 120, 240, Infinity];
  let paused = $state(false);
  let graphics = $state(true);
  let frameGeneration = $state(false);
  let scale = $state(1);
  let upscaler = $state<Upscaler>("fsr");
  let gpu = $state(true);
  let fps = $state(30);
  let stats = $state<ThreeViewStats | null>(null);
  let error = $state("");
  let index = $state(0);
  const picture = $derived(images[index]);

  function show(step: number) {
    index = (index + step + images.length) % images.length;
    error = "";
  }

  useInput((event) => {
    if (event.key === "q") app.exit();
    else if (event.key === " ") paused = !paused;
    else if (event.key === "g") graphics = !graphics;
    else if (event.key === "f") frameGeneration = !frameGeneration;
    else if (event.key === "s")
      scale = SCALES[(SCALES.indexOf(scale) + 1) % SCALES.length];
    else if (event.key === "u")
      upscaler =
        UPSCALERS[(UPSCALERS.indexOf(upscaler) + 1) % UPSCALERS.length];
    else if (event.key === "c") gpu = !gpu;
    else if (event.key === "r")
      fps = FRAME_RATES[(FRAME_RATES.indexOf(fps) + 1) % FRAME_RATES.length];
    else if (event.key === "n") show(1);
    else if (event.key === "p") show(-1);
  });

  // the protocol, not the terminal: Ghostty and others speak kitty's protocol
  const PROTOCOL_NAMES = {
    kitty: "kitty graphics protocol",
    iterm: "iTerm2 image protocol",
    sixel: "sixel",
    blocks: "half blocks",
  };
  const protocol = $derived(
    PROTOCOL_NAMES[graphics ? app.imageProtocol : "blocks"],
  );
  // The stats say which upscaler ran (FSR 3 falls back to FSR 1 where it
  // can't run) and where. The device is only named when it isn't the one
  // the scene was drawn on.
  const UPSCALER_NAMES = { fsr3: "FSR 3", fsr1: "FSR 1", bilinear: "bilinear" };
  const upscaling = $derived.by(() => {
    if (!stats?.upscaledWith) return upscaler === "fsr1" ? "FSR 1" : upscaler;
    const name = UPSCALER_NAMES[stats.upscaledWith];
    return stats.upscaledWith !== "bilinear" &&
      stats.fsrDevice &&
      stats.fsrDevice !== stats.renderDevice
      ? `${name} on ${stats.fsrDevice}`
      : name;
  });
  const generation = $derived(
    !frameGeneration
      ? "off"
      : stats?.frameGeneration === "fsr3"
        ? "with FSR 3"
        : stats?.frameGeneration === "mudui"
          ? "with mudui's"
          : "on",
  );
  const status = $derived(
    stats
      ? `${stats.fps.toFixed(0)} fps (${stats.renderedFps.toFixed(0)} rendered) · ` +
          `render ${stats.renderWidth}×${stats.renderHeight} on ${stats.renderDevice} in ${stats.renderTime.toFixed(1)} ms · ` +
          `shown at ${stats.outputWidth}×${stats.outputHeight} (+${stats.postTime.toFixed(1)} ms) · ` +
          `${stats.triangles} triangles`
      : "starting…",
  );
</script>

<box height="100%" padding="0 1">
  <box row gap={2} grow={1}>
    <box width="40%">
      <txt bold wrap="truncate">
        {picture.name}{images.length > 1
          ? ` (${index + 1}/${images.length})`
          : ""}
      </txt>
      <Image
        src={picture.src}
        {graphics}
        grow={1}
        alt="loading…"
        onerror={(e) => (error = e.message)}
      />
      {#if error}<txt color="red">{error}</txt>{/if}
    </box>
    <box grow={1}>
      <txt bold>three.js</txt>
      <ThreeView
        {scene}
        {camera}
        {paused}
        {graphics}
        {frameGeneration}
        {upscaler}
        {gpu}
        {fps}
        renderScale={scale}
        grow={1}
        onframe={animate}
        onstats={(s) => (stats = s)}
      />
    </box>
  </box>
  <txt dim wrap="truncate">
    {protocol} · max {fps === Infinity ? "unlimited" : `${fps} fps`} · scale {scale}{scale <
    1
      ? ` with ${upscaling}`
      : ""} · frame generation
    {generation} · {status}
  </txt>
  <KeyHints
    hints={{
      space: paused ? "play" : "pause",
      ...(images.length > 1 ? { n: "next image", p: "previous image" } : {}),
      f: "frame generation",
      s: "render scale",
      r: "max fps",
      u: "upscaler",
      c: gpu ? "use the CPU" : "use the GPU",
      g: "graphics",
      q: "quit",
    }}
  />
</box>
