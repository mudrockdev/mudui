<!--
  A terminal window (daisyUI's mockup-window) with an optional title in the
  title bar. It is dark in both site themes, like a real terminal.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";

  interface Props {
    /** Text in the title bar, such as the command that is running */
    title?: string;
    children: Snippet;
    class?: ClassValue;
  }

  let { title, children, class: className }: Props = $props();
</script>

<div
  class={["mockup-window border border-white/10 ps-4 shadow-lg", className]}
  style:background="var(--term-chrome)"
  style:color="var(--term-fg)"
>
  {#if title}
    <span
      class="pointer-events-none absolute inset-x-16 top-4 truncate text-center font-mono text-xs opacity-60"
    >
      {title}
    </span>
  {/if}
  <div class="-ms-4 border-t border-white/10" style:background="var(--term-bg)">
    {@render children()}
  </div>
</div>
