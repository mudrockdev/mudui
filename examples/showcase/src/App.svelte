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
  let paused = $state(false);
  let graphics = $state(true);
  let frameGeneration = $state(false);
  let scale = $state(1);
  let upscaler = $state<Upscaler>("fsr");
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
      upscaler = upscaler === "fsr" ? "bilinear" : "fsr";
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
  const status = $derived(
    stats
      ? `${stats.fps.toFixed(0)} fps (${stats.renderedFps.toFixed(0)} rendered) · ` +
          `render ${stats.renderWidth}×${stats.renderHeight} in ${stats.renderTime.toFixed(1)} ms · ` +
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
        renderScale={scale}
        grow={1}
        onframe={animate}
        onstats={(s) => (stats = s)}
      />
    </box>
  </box>
  <txt dim wrap="truncate">
    {protocol} · scale {scale}{scale < 1 ? ` with ${upscaler}` : ""} · frame generation
    {frameGeneration ? "on" : "off"} · {status}
  </txt>
  <KeyHints
    hints={{
      space: paused ? "play" : "pause",
      ...(images.length > 1 ? { n: "next image", p: "previous image" } : {}),
      f: "frame generation",
      s: "render scale",
      u: "upscaler",
      g: "graphics",
      q: "quit",
    }}
  />
</box>
