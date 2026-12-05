<script lang="ts">
  import { useInput, type TElement } from "../../src/lib/index.ts";

  type Refs = { box?: TElement | null; label?: TElement | null };
  let { refs = {} }: { refs?: Refs } = $props();

  let show = $state(true);
  let box: TElement | null = $state(null);
  let label: TElement | null = $state(null);

  $effect(() => {
    refs.box = box;
    refs.label = label;
  });

  useInput((event) => {
    if (event.is("t")) show = !show;
  });
</script>

{#if show}
  <box bind:this={box} focusable>
    <txt bind:this={label}>bound: {box ? "yes" : "no"}</txt>
  </box>
{/if}
