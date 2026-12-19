/**
 * Runs a mudui app in the page. `LiveTerminal.svelte` imports this module
 * only in the browser: mudui's renderer needs Svelte's client runtime, so it
 * can't load while the site is prerendered.
 */
import { App } from "mudui";
import type { Component } from "svelte";
import { screenToData } from "#lib/screen-data.ts";
import type { ScreenData } from "#lib/screens.ts";
import { BrowserTerminal } from "./browser-terminal.ts";

export { keyboardInput, mouseButton, mouseInput, pasteInput } from "./keys.ts";

export interface DemoOptions {
  width: number;
  height: number;
  /** Called with each new frame */
  onFrame: (screen: ScreenData) => void;
  /** Called when the app exits, with the error if it crashed */
  onExit: (error?: unknown) => void;
}

export interface DemoSession {
  /** Sends raw terminal input to the app */
  input(data: string): void;
  /** Stops the app */
  stop(): void;
}

/** Starts `component` as a full-screen mudui app in a terminal of the given size */
export function runDemo(
  component: Component,
  options: DemoOptions,
): DemoSession {
  let frameRequested = false;

  // mudui draws at most 60 times a second; the page redraws once per animation frame
  const terminal = new BrowserTerminal(options.width, options.height, () => {
    if (frameRequested) return;
    frameRequested = true;
    requestAnimationFrame(() => {
      frameRequested = false;
      // this runs on a later frame, after `app` below is set
      options.onFrame(screenToData(app.screen));
    });
  });

  const app = new App(component, {
    terminal,
    fullscreen: true,
    mouse: true,
    // ctrl+c belongs to the demo, and a page can't be "exited"
    exitOnCtrlC: false,
    handleErrors: false,
  });
  options.onFrame(screenToData(app.screen));
  app.waitUntilExit().then(
    () => options.onExit(),
    (error) => options.onExit(error),
  );

  return {
    input(data) {
      try {
        terminal.input(data);
      } catch (error) {
        app?.exit(error);
      }
    },
    stop() {
      app?.exit();
    },
  };
}
