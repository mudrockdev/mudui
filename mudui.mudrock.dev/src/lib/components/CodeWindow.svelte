<!--
  A code sample in a terminal window. `html` is the output of `highlight()`
  from `src/lib/server/highlight.ts`, made while the page was prerendered.
-->
<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import TerminalWindow from "./TerminalWindow.svelte";

  interface Props {
    /** The file name, shown in the title bar */
    title: string;
    /** Highlighted HTML from `highlight()` */
    html: string;
    class?: ClassValue;
  }

  let { title, html, class: className }: Props = $props();
</script>

<TerminalWindow {title} class={className}>
  <div class="code-window">
    {@html html}
  </div>
</TerminalWindow>

<style>
  .code-window :global(pre) {
    overflow-x: auto;
    padding: 1rem;
    background: transparent !important;
    font-family: var(--font-mono);
    font-size: 0.875rem;
    line-height: 1.65;
  }
</style>
