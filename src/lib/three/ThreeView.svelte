<!--
  @component
  Renders a three.js scene in the terminal and keeps it animated. Terminals
  have no WebGL, so the scene is drawn on the GPU through Vulkan by
  `GpuRenderer`, or on the CPU by `SoftwareRenderer` when there is no GPU. It
  is then shown like an image: with real pixels where the terminal supports
  it, and with half-block characters elsewhere.

  The view fills its box: 100% wide, and 16 rows tall unless you set
  `height`, or `grow` to fill the free space. It renders at the pixel size of that box, at most
  `maxPixels`, and sets a perspective camera's aspect ratio to match.

  To render fewer pixels, lower `renderScale`: frames are then scaled up
  with AMD FSR 3 on GPUs that can run it, and with AMD FSR 1 everywhere
  else. `frameGeneration` renders every other frame and makes the ones in
  between from the motion of the pixels: with FSR 3's frame generation
  alongside FSR 3, and with mudui's own otherwise.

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
  import { GpuFsr } from "./fsr-gpu.js";
  import { Fsr3, type Fsr3Frame } from "./fsr3/fsr3.js";
  import { GpuRenderer } from "./gpu-renderer.js";
  import {
    SoftwareRenderer,
    type RenderedFrame,
    type SceneRenderer,
  } from "./renderer.js";
  import type { ThreeViewStats, Upscaler } from "./types.js";

  let {
    scene,
    camera,
    fps = 30,
    paused = false,
    renderScale = 1,
    upscaler = "fsr",
    sharpness = 0.2,
    gpu = true,
    frameGeneration = false,
    maxPixels = 256_000,
    renderer,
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
    /**
     * Frames shown per second, generated ones included (default 30).
     * `Infinity` shows them as fast as they can be made. The app has its
     * own limit too (`fps` in `render()`, default 60), so raise that as well
     * to go faster than 60.
     */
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
     * `'fsr'`, AMD FidelityFX Super Resolution).
     *
     * `'fsr'` uses FSR 3 when the scene is drawn by a `GpuRenderer` on a
     * hardware GPU that can run it (Vulkan 1.2 with subgroup operations,
     * which most GPUs from the last ten years have), with a
     * `PerspectiveCamera`. FSR 3 combines the frames it has seen into a
     * sharper picture, and its frame generation makes the frames in between.
     * Everywhere else, `'fsr'` uses FSR 1, which scales each frame on its
     * own; `'fsr1'` always does. `onstats` reports which one ran, and why
     * FSR 3 didn't.
     *
     * FSR 1 runs on the GPU when it can (see `gpu`): reaching 640×400 takes
     * about 0.3 ms on a desktop GPU, but about 28 ms on the CPU, where it
     * only helps scenes that are slower than that to render at full size.
     * `'bilinear'` is softer and fast anywhere; `'none'` leaves the scaling
     * to the terminal.
     */
    upscaler?: Upscaler;
    /** FSR's sharpening, in stops: 0 is the sharpest, 2 barely sharpens (default 0.2) */
    sharpness?: number;
    /**
     * Draws the scene and runs FSR on the GPU through Vulkan (default
     * `true`). Without a GPU, both use a software Vulkan driver such as
     * Mesa's llvmpipe, which spreads the work over every CPU core and is
     * still several times faster than JavaScript. Without Vulkan at all,
     * both run in JavaScript (`SoftwareRenderer` and `fsrUpscale`).
     * `onstats` reports where they ran; `MUDUI_GPU=off` in the environment
     * turns the GPU off for the whole app.
     */
    gpu?: boolean;
    /**
     * Renders every other frame and generates the ones in between from the
     * motion of the pixels (default `false`), at the cost of half a frame of
     * delay. When FSR 3 runs (see `upscaler`), its frame generation does
     * this on the GPU, at any `renderScale`, in about a millisecond.
     * Elsewhere mudui generates them on the CPU, which takes about 18 ms at
     * 640×400 on a desktop CPU, so it only raises the frame rate for scenes
     * that are slower than that to render.
     */
    frameGeneration?: boolean;
    /**
     * The most pixels to show (default 256,000, about 640×400). Terminals
     * with a graphics protocol show a cell as many pixels, so this keeps big
     * views fast, above all when the scene is drawn on the CPU.
     */
    maxPixels?: number;
    /**
     * The renderer to draw with, to change its settings or to choose one
     * yourself. By default the view makes its own: a `GpuRenderer` when
     * `gpu` is on and there is a GPU, and a `SoftwareRenderer` otherwise.
     * The view disposes the renderer when it is destroyed.
     */
    renderer?: SceneRenderer;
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
  let pending: RgbaImage | null = null;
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
  /** The renderer the view made, when the `renderer` prop isn't set */
  let own_renderer: SceneRenderer | null = null;
  /** The `gpu` setting `own_renderer` was made for */
  let own_renderer_gpu = false;
  /** FSR on the GPU: undefined until it's first needed, null when there is no GPU */
  let gpu_fsr: GpuFsr | null | undefined;
  /** Where FSR last ran, for `onstats` */
  let fsr_device: string | null = null;
  /** FSR 3 for the current output size, made when it is first needed */
  let fsr3: Fsr3 | null = null;
  /** Whether a renderer's GPU can run FSR 3, checked once per renderer */
  let fsr3_check: { renderer: GpuRenderer; problem: string | null } | null =
    null;
  /** Why FSR 3 stopped, when it failed while running */
  let fsr3_failure: string | null = null;
  /** Whether the last frame was drawn through FSR 3, so it knows when its old frames are stale */
  let fsr3_last = false;
  /** What scaled frames up and made the frames in between, for `onstats` */
  let upscaled_with: ThreeViewStats["upscaledWith"] = null;
  let generated_with: ThreeViewStats["frameGeneration"] = null;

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
    /** Milliseconds since the last frame */
    let delta = 0;
    if (advance) {
      started ||= now;
      delta = last ? now - last : 0;
      last = now;
      onframe?.(delta / 1000, (now - started) / 1000);
    } else last = 0;

    const size = output;
    const scale = Math.min(1, Math.max(0.05, renderScale));
    const perspective = camera as PerspectiveCamera;
    if (perspective.isPerspectiveCamera && perspective.aspect !== size.aspect) {
      perspective.aspect = size.aspect;
      perspective.updateProjectionMatrix();
    }
    const render_width = Math.round(size.width * scale);
    const render_height = Math.round(size.height * scale);
    const upscales = render_width < size.width || render_height < size.height;
    const active = current_renderer();
    if (
      upscaler === "fsr" &&
      (upscales || frameGeneration) &&
      fsr3_problem(active) === null
    ) {
      const fsr3_started = performance.now();
      const result = render_fsr3(
        active as GpuRenderer,
        render_width,
        render_height,
        frameGeneration && advance,
        delta,
      );
      if (result) {
        stats.rendered++;
        stats.render += active.info.time;
        stats.post += performance.now() - fsr3_started - active.info.time;
        upscaled_with = upscales ? "fsr3" : null;
        if (upscales) fsr_device = active.deviceName;
        generated_with = frameGeneration ? "fsr3" : null;
        // mudui's frame generation would interpolate across FSR 3's frames
        previous = null;
        pending = result.between ? result.frame : null;
        show(result.between ?? result.frame);
        report();
        return;
      }
    }
    fsr3_last = false;
    upscaled_with = !upscales
      ? null
      : upscaler === "fsr" || upscaler === "fsr1"
        ? "fsr1"
        : upscaler === "bilinear"
          ? "bilinear"
          : null;
    generated_with = frameGeneration ? "mudui" : null;

    const rendered = render(render_width, render_height);
    stats.rendered++;
    stats.render += current_renderer().info.time;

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

  /** The renderer to draw the next frame with */
  function current_renderer(): SceneRenderer {
    if (renderer) return renderer;
    if (own_renderer && own_renderer_gpu === gpu) return own_renderer;
    own_renderer?.dispose();
    own_renderer = null;
    if (gpu) {
      try {
        own_renderer = GpuRenderer.open();
      } catch {
        // no usable GPU: draw on the CPU
      }
    }
    own_renderer ??= new SoftwareRenderer();
    own_renderer_gpu = gpu;
    return own_renderer;
  }

  /** Why FSR 3 can't draw with this renderer and camera, or `null` when it can */
  function fsr3_problem(active: SceneRenderer): string | null {
    if (fsr3_failure) return fsr3_failure;
    if (!(active instanceof GpuRenderer)) {
      return "FSR 3 needs the scene drawn on the GPU, by a GpuRenderer";
    }
    if (!Fsr3.canUse(camera)) {
      return "FSR 3 needs a PerspectiveCamera, for its field of view";
    }
    if (fsr3_check?.renderer !== active) {
      fsr3_check = { renderer: active, problem: Fsr3.unsupported(active) };
    }
    return fsr3_check.problem;
  }

  /**
   * Draws a frame through FSR 3. Returns `null` when FSR 3 failed (a lost
   * device, or out of memory), and doesn't try it again.
   */
  function render_fsr3(
    active: GpuRenderer,
    width: number,
    height: number,
    generate: boolean,
    delta: number,
  ): Fsr3Frame | null {
    const size = output;
    if (
      fsr3 &&
      (fsr3.renderer !== active ||
        fsr3.width !== size.width ||
        fsr3.height !== size.height)
    ) {
      fsr3.destroy();
      fsr3 = null;
    }
    try {
      fsr3 ??= new Fsr3(active, size.width, size.height);
      const result = fsr3.render(scene, camera as PerspectiveCamera, {
        renderWidth: width,
        renderHeight: height,
        sharpness,
        frameGeneration: generate,
        deltaTime: delta,
        reset: !fsr3_last,
      });
      fsr3_last = true;
      return result;
    } catch (error) {
      fsr3?.destroy();
      fsr3 = null;
      fsr3_last = false;
      const message = error instanceof Error ? error.message : String(error);
      fsr3_failure = `FSR 3 stopped working: ${message}`;
      return null;
    }
  }

  /** Draws the scene at this size */
  function render(width: number, height: number): RenderedFrame {
    const active = current_renderer();
    active.setSize(width, height);
    try {
      return active.render(scene, camera);
    } catch (error) {
      if (active !== own_renderer || !(active instanceof GpuRenderer)) {
        throw error;
      }
      // the GPU failed (a lost device, or out of memory): use the CPU from now on
      active.dispose();
      own_renderer = new SoftwareRenderer(width, height);
      return own_renderer.render(scene, camera);
    }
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
    } else if (upscaler === "fsr" || upscaler === "fsr1") {
      shown = fsr(image, out_width, out_height);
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

  /** Upscales with FSR on the GPU, or on the CPU when there is no GPU */
  function fsr(image: RgbaImage, out_width: number, out_height: number) {
    if (gpu && gpu_fsr === undefined) {
      try {
        gpu_fsr = GpuFsr.open();
      } catch {
        gpu_fsr = null;
      }
    }
    if (gpu && gpu_fsr) {
      try {
        const shown = gpu_fsr.upscale(image, out_width, out_height, {
          sharpness,
        });
        fsr_device = gpu_fsr.deviceName;
        return shown;
      } catch {
        // the GPU failed (a lost device, or out of memory): use the CPU from now on
        gpu_fsr.close();
        gpu_fsr = null;
      }
    }
    fsr_device = "CPU";
    return fsrUpscale(image, out_width, out_height, { sharpness });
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
      renderWidth: current_renderer().width,
      renderHeight: current_renderer().height,
      outputWidth: output.width,
      outputHeight: output.height,
      triangles: current_renderer().info.triangles,
      renderDevice: current_renderer().deviceName,
      upscaledWith: upscaled_with,
      fsrDevice: fsr_device,
      frameGeneration: generated_with,
      fsr3Unavailable:
        upscaler === "fsr" ? fsr3_problem(current_renderer()) : null,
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
    gpu_fsr?.close();
    fsr3?.destroy();
    renderer?.dispose();
    own_renderer?.dispose();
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
