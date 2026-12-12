<!--
  Runs a mudui demo in the page: the real runtime, layout and painting, with
  a terminal that is drawn with TerminalScreen. Keys, clicks, the wheel and
  pasting reach the app as they would in a terminal.

  The demo starts when the terminal scrolls into view. While it has focus it
  gets every key, Tab included; Escape and then Tab moves focus out of it.
-->
<script lang="ts">
  import type { Component } from "svelte";
  import type { ScreenData } from "#lib/screens.ts";
  import type { DemoSession } from "#lib/terminal/run-demo.ts";
  import TerminalScreen from "./TerminalScreen.svelte";

  interface Props {
    /** Loads the demo component. Only called in the browser. */
    load: () => Promise<{ default: Component<any> }>;
    /** Size in terminal cells */
    width: number;
    height: number;
    /** Describes the demo for screen readers */
    label: string;
  }

  let { load, width, height, label }: Props = $props();

  type Runtime = typeof import("#lib/terminal/run-demo.ts");

  let element: HTMLDivElement;
  let runtime: Runtime | undefined;
  let session: DemoSession | undefined;
  let screen = $state<ScreenData>(blankScreen());
  let status = $state<"waiting" | "running" | "exited" | "failed">("waiting");
  let errorMessage = $state("");
  let focused = $state(false);
  /** Escape was the last key, so Tab now leaves the terminal */
  let escaped = false;
  /** The mouse button held down, for drags */
  let pressedButton: number | undefined;

  function blankScreen(): ScreenData {
    return { width, height, rows: Array.from({ length: height }, () => []) };
  }

  async function start() {
    status = "running";
    try {
      const [loaded, demo] = await Promise.all([
        import("#lib/terminal/run-demo.ts"),
        load(),
      ]);
      runtime = loaded;
      session = runtime.runDemo(demo.default, {
        width,
        height,
        onFrame: (frame) => (screen = frame),
        onExit(error) {
          session = undefined;
          if (error) fail(error);
          else status = "exited";
        },
      });
    } catch (error) {
      fail(error);
    }
  }

  function fail(error: unknown) {
    status = "failed";
    errorMessage = error instanceof Error ? error.message : String(error);
    console.error(error);
  }

  function restart() {
    session?.stop();
    session = undefined;
    screen = blankScreen();
    start();
    element.focus();
  }

  // Start when the terminal is about to scroll into view, and stop when the page goes away
  $effect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (
          entries.some((entry) => entry.isIntersecting) &&
          status === "waiting"
        ) {
          observer.disconnect();
          start();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      session?.stop();
    };
  });

  // The wheel scrolls the demo, not the page, but only while the demo has focus.
  // Svelte's onwheel is passive, so this listener is added by hand.
  $effect(() => {
    const onWheel = (event: WheelEvent) => {
      if (!focused || !session || !runtime) return;
      const cell = cellAt(event);
      if (!cell) return;
      event.preventDefault();
      const button =
        event.deltaY < 0
          ? runtime.mouseButton.wheelUp
          : runtime.mouseButton.wheelDown;
      session.input(runtime.mouseInput(button, cell.x, cell.y));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  });

  function onkeydown(event: KeyboardEvent) {
    if (!session || !runtime) return;
    if (event.key === "Tab" && escaped) {
      escaped = false;
      return; // let the browser move focus out of the terminal
    }
    escaped = event.key === "Escape";
    const input = runtime.keyboardInput(event);
    if (input === undefined) return;
    event.preventDefault();
    session.input(input);
  }

  function onpaste(event: ClipboardEvent) {
    const text = event.clipboardData?.getData("text/plain");
    if (!text || !session || !runtime) return;
    event.preventDefault();
    session.input(runtime.pasteInput(text));
  }

  /** The cell under the pointer, counted from 0, or undefined outside the grid */
  function cellAt(event: MouseEvent): { x: number; y: number } | undefined {
    const grid = element.querySelector<HTMLElement>("[data-terminal-grid]");
    const firstRow = grid?.firstElementChild;
    if (!grid || !firstRow) return undefined;

    // Monospace characters are all as wide as one cell: measure ten of them
    const probe = document.createElement("span");
    probe.textContent = "0000000000";
    probe.style.position = "absolute";
    probe.style.visibility = "hidden";
    grid.append(probe);
    const cellWidth = probe.getBoundingClientRect().width / 10;
    probe.remove();

    const origin = firstRow.getBoundingClientRect();
    const x = Math.floor((event.clientX - origin.left) / cellWidth);
    const y = Math.floor((event.clientY - origin.top) / origin.height);
    if (x < 0 || y < 0 || x >= width || y >= height) return undefined;
    return { x, y };
  }

  function onpointerdown(event: PointerEvent) {
    if (!session || !runtime || event.pointerType === "touch") return;
    const cell = cellAt(event);
    if (!cell) return;
    pressedButton = event.button === 1 ? 1 : event.button === 2 ? 2 : 0;
    session.input(runtime.mouseInput(pressedButton, cell.x, cell.y));
  }

  function onpointermove(event: PointerEvent) {
    if (pressedButton === undefined || !session || !runtime) return;
    const cell = cellAt(event);
    if (cell)
      session.input(
        runtime.mouseInput(pressedButton, cell.x, cell.y, { moving: true }),
      );
  }

  function onpointerup(event: PointerEvent) {
    if (pressedButton === undefined || !session || !runtime) return;
    const cell = cellAt(event);
    if (cell) {
      session.input(
        runtime.mouseInput(pressedButton, cell.x, cell.y, { pressed: false }),
      );
    }
    pressedButton = undefined;
  }

  // Taps act as clicks on phones, where the pointer events above are skipped
  function onclick(event: MouseEvent) {
    if (!session || !runtime || (event as PointerEvent).pointerType !== "touch")
      return;
    const cell = cellAt(event);
    if (!cell) return;
    session.input(runtime.mouseInput(0, cell.x, cell.y));
    session.input(runtime.mouseInput(0, cell.x, cell.y, { pressed: false }));
  }
</script>

<div class="relative">
  <!-- An application role takes keys and clicks itself, which these checks don't know about -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={element}
    role="application"
    aria-roledescription="terminal"
    aria-label={label}
    tabindex="0"
    class={[
      "cursor-default outline-none select-none",
      focused && "ring-2 ring-primary ring-inset",
    ]}
    onfocus={() => (focused = true)}
    onblur={() => {
      focused = false;
      escaped = false;
    }}
    {onkeydown}
    {onpaste}
    {onpointerdown}
    {onpointermove}
    {onpointerup}
    {onclick}
    oncontextmenu={(event) => session && event.preventDefault()}
  >
    <TerminalScreen {screen} label="{label}, the current frame" />
  </div>

  {#if status === "exited" || status === "failed"}
    <div
      class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-4 text-center"
    >
      <p class="text-sm" style:color="var(--term-fg)">
        {status === "exited"
          ? "The demo has exited."
          : `The demo stopped with an error: ${errorMessage}`}
      </p>
      <button type="button" class="btn btn-sm btn-primary" onclick={restart}
        >Restart</button
      >
    </div>
  {:else if !focused && status === "running"}
    <p
      class="pointer-events-none absolute end-3 bottom-2 rounded px-2 py-0.5 font-mono text-xs opacity-70"
      style:background="var(--term-chrome)"
      style:color="var(--term-fg)"
    >
      Click to try it
    </p>
  {/if}
</div>
