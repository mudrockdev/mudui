<!--
  @component
  Renders a three.js scene in the terminal and keeps it animated. The scene
  is drawn on the CPU by `SoftwareRenderer` (terminals have no WebGL), then
  shown like an image: with real pixels where the terminal supports it, and
  with half-block characters elsewhere.

  The view fills its box: 100% wide, and 16 rows tall unless you set
  `height`, or `grow` to fill the free space. It renders at the pixel size of that box, at most
  `maxPixels`, and sets a perspective camera's aspect ratio to match.

  To render fewer pixels, lower `renderScale`: frames are then scaled up
  with AMD FSR 1. `frameGeneration` renders every other frame and makes the
  ones in between from the motion of the pixels.

  ```svelte
  <script lang="ts">
    import * as THREE from "three";
    import { ThreeView } from "mudui/three";

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.z = 3;
    const cube = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ color: "orange" }),
    );
    scene.add(cube, new THREE.DirectionalLight("white", 3));
  </script>

  <ThreeView {scene} {camera} onframe={(delta) => (cube.rotation.y += delta)} />
  ```
-->
<script lang="ts">
  import type { Camera, PerspectiveCamera, Scene } from "three";
  import { onDestroy, untrack } from "svelte";
  import { resample, type RgbaImage } from "../renderer/image.js";
  import { useApp } from "../runtime/context.js";
  import type { LayoutEvent } from "../runtime/events.js";
  import type { BitmapAttributes } from "../types.js";
  import { generateFrame } from "./frame-generation.js";
  import { fsrUpscale } from "./fsr.js";
  import { SoftwareRenderer, type RenderedFrame } from "./renderer.js";
  import type { ThreeViewStats, Upscaler } from "./types.js";

  let {
    scene,
    camera,
    fps = 30,
    paused = false,
    renderScale = 1,
    upscaler = "fsr",
    sharpness = 0.2,
    frameGeneration = false,
    maxPixels = 256_000,
    renderer = new SoftwareRenderer(),
    onframe,
    onstats,
    onlayout,
    width = "100%",
    height,
    grow,
    graphics,
    children: _children,
    ...rest
  }: Omit<BitmapAttributes, "src" | "fit"> & {
    /** The scene to draw */
    scene: Scene;
    /** The camera to draw it with. A `PerspectiveCamera` gets its `aspect` set to fit the view. */
    camera: Camera;
    /** Frames shown per second, generated ones included (default 30) */
    fps?: number;
    /** Stops the animation; the last frame stays, and is redrawn when the view changes size */
    paused?: boolean;
    /**
     * Renders at this fraction of the shown size, then scales up with
     * `upscaler` (default 1). 0.5 renders a quarter of the pixels.
     */
    renderScale?: number;
    /**
     * How frames are scaled up when `renderScale` is below 1 (default
     * `'fsr'`, AMD FidelityFX Super Resolution 1). `'bilinear'` is much
     * faster and softer; `'none'` leaves the scaling to the terminal. FSR
     * takes about 28 ms to reach 640×400 on a desktop CPU, so it only helps
     * scenes that are slower than that to render at full size.
     */
    upscaler?: Upscaler;
    /** FSR's sharpening, in stops: 0 is the sharpest, 2 barely sharpens (default 0.2) */
    sharpness?: number;
    /**
     * Renders every other frame and generates the ones in between from the
     * motion of the pixels (default `false`), at the cost of half a frame of
     * delay. Generating a frame takes time too (about 18 ms at 640×400 on a
     * desktop CPU), so it only raises the frame rate for scenes that are
     * slower than that to render.
     */
    frameGeneration?: boolean;
    /**
     * The most pixels to show (default 256,000, about 640×400). Terminals
     * with a graphics protocol show a cell as many pixels, and the scene is
     * drawn on the CPU, so this keeps big views fast.
     */
    maxPixels?: number;
    /** The renderer to draw with, to change its settings (default: a new `SoftwareRenderer`) */
    renderer?: SoftwareRenderer;
    /** Called before each rendered frame, to animate the scene. `delta` and `time` are in seconds. */
    onframe?: (delta: number, time: number) => void;
    /** Called about once a second with frame rates and timings */
    onstats?: (stats: ThreeViewStats) => void;
  } = $props();

  const app = useApp();

  let frame = $state.raw<RgbaImage | null>(null);
  let columns = $state(0);
  let rows = $state(0);

  /** The pixel size frames are shown at */
  const output = $derived.by(() => {
    // read the terminal size to update when it, or the cell size, changes
    void app.size.columns;
    const cell = app.cellSize;
    const blocks = graphics === false || app.imageProtocol === "blocks";
    // half blocks show two pixels per cell; graphics show the cell's real pixels
    let pixels_x = blocks ? columns : columns * cell.width;
    let pixels_y = blocks ? rows * 2 : rows * cell.height;
    if (!blocks) {
      const scale = Math.min(
        1,
        Math.sqrt(maxPixels / Math.max(1, pixels_x * pixels_y)),
      );
      pixels_x = Math.round(pixels_x * scale);
      pixels_y = Math.round(pixels_y * scale);
    }
    return {
      width: Math.max(1, pixels_x),
      height: Math.max(1, pixels_y),
      // the shape of the box on screen
      aspect: (columns * cell.width) / Math.max(1, rows * cell.height),
    };
  });

  let previous: RenderedFrame | null = null;
  /** A rendered frame to show on the next tick, after the generated one before it */
  let pending: RenderedFrame | null = null;
  let started = 0;
  let last = 0;
  /** Whether the last frame shown is still waiting for the app to draw it */
  let waiting = false;
  /** A tick came while waiting; it runs as soon as the app has drawn */
  let skipped = false;
  let catch_up: ReturnType<typeof setTimeout> | undefined;

  // Rendering a frame the app hasn't drawn the last one yet would be wasted:
  // the new frame would replace it unseen. This happens when `fps` asks for
  // more frames than the CPU can render.
  const stop_frames = app.onFrame(() => {
    waiting = false;
    if (!skipped) return;
    skipped = false;
    // not from inside the app's render(): let it finish first
    catch_up = setTimeout(() => tick(true), 0);
  });
  const stats = {
    since: performance.now(),
    shown: 0,
    rendered: 0,
    render: 0,
    post: 0,
  };

  function handle_layout(event: LayoutEvent) {
    columns = event.contentWidth;
    rows = event.contentHeight;
    onlayout?.(event);
  }

  /** Renders a frame (or shows the pending one). `advance` moves the animation along. */
  function tick(advance: boolean) {
    if (columns === 0 || rows === 0) return;
    if (advance && waiting) {
      skipped = true;
      return;
    }
    if (pending && advance) {
      show(pending);
      pending = null;
      report();
      return;
    }

    const now = performance.now();
    if (advance) {
      started ||= now;
      const delta = last ? (now - last) / 1000 : 0;
      last = now;
      onframe?.(delta, (now - started) / 1000);
    } else last = 0;

    const size = output;
    const scale = Math.min(1, Math.max(0.05, renderScale));
    renderer.setSize(
      Math.round(size.width * scale),
      Math.round(size.height * scale),
    );
    const perspective = camera as PerspectiveCamera;
    if (perspective.isPerspectiveCamera && perspective.aspect !== size.aspect) {
      perspective.aspect = size.aspect;
      perspective.updateProjectionMatrix();
    }
    const rendered = renderer.render(scene, camera);
    stats.rendered++;
    stats.render += renderer.info.time;

    const generate =
      frameGeneration &&
      advance &&
      previous !== null &&
      previous.width === rendered.width &&
      previous.height === rendered.height;
    if (generate) {
      const post_started = performance.now();
      const between = generateFrame(previous!, rendered);
      stats.post += performance.now() - post_started;
      show(between);
      pending = rendered;
    } else {
      pending = null;
      show(rendered);
    }
    previous = rendered;
    report();
  }

  /** Shows a frame, scaled to the output size */
  function show(image: RgbaImage) {
    const { width: out_width, height: out_height } = output;
    const post_started = performance.now();
    let shown: RgbaImage;
    if (image.width === out_width && image.height === out_height) {
      // a new object, so the bitmap knows the pixels changed
      shown = {
        width: image.width,
        height: image.height,
        pixels: image.pixels,
      };
    } else if (upscaler === "fsr") {
      shown = fsrUpscale(image, out_width, out_height, { sharpness });
    } else if (upscaler === "bilinear") {
      const crop = { x: 0, y: 0, width: image.width, height: image.height };
      shown = {
        width: out_width,
        height: out_height,
        pixels: resample(image, crop, out_width, out_height),
      };
    } else {
      shown = {
        width: image.width,
        height: image.height,
        pixels: image.pixels,
      };
    }
    stats.post += performance.now() - post_started;
    stats.shown++;
    frame = shown;
    waiting = true;
  }

  function report() {
    const now = performance.now();
    const elapsed = now - stats.since;
    if (elapsed < 1000) return;
    onstats?.({
      fps: (stats.shown * 1000) / elapsed,
      renderedFps: (stats.rendered * 1000) / elapsed,
      renderTime: stats.render / Math.max(1, stats.rendered),
      postTime: stats.post / Math.max(1, stats.shown),
      renderWidth: renderer.width,
      renderHeight: renderer.height,
      outputWidth: output.width,
      outputHeight: output.height,
      triangles: renderer.info.triangles,
    });
    Object.assign(stats, {
      since: now,
      shown: 0,
      rendered: 0,
      render: 0,
      post: 0,
    });
  }

  $effect(() => {
    // draw again whenever the size changes, even while paused
    void output;
    if (columns === 0 || rows === 0) return;
    untrack(() => tick(!paused));
    if (paused) {
      pending = null;
      return;
    }
    const timer = setInterval(() => tick(true), 1000 / Math.max(1, fps));
    return () => {
      clearInterval(timer);
      clearTimeout(catch_up);
      skipped = false;
    };
  });

  onDestroy(() => {
    stop_frames();
    clearTimeout(catch_up);
    renderer.dispose();
  });
</script>

<bitmap
  src={frame}
  fit="fill"
  {width}
  height={height ?? (grow ? undefined : 16)}
  {grow}
  {graphics}
  onlayout={handle_layout}
  {...rest}
/>
