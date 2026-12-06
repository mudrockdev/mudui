<script lang="ts">
  import { Button, Spinner } from "mudui";

  const steps = ["Compiling components", "Bundling", "Writing dist/"];
  let step = $state(0);
  const done = $derived(step === steps.length);

  // move to the next step every 1.5 seconds until the build is done
  $effect(() => {
    if (done) return;
    const timer = setTimeout(() => step++, 1500);
    return () => clearTimeout(timer);
  });
</script>

<box padding="1 2" gap={1}>
  {#if done}
    <txt color="green">✓ Build finished</txt>
  {:else}
    <Spinner label="{steps[step]}…" />
  {/if}
  <box row gap={3}>
    <Spinner type="line" label="line" />
    <Spinner type="arc" label="arc" />
    <Spinner type="bounce" label="bounce" />
    <Spinner type="square" label="square" color="magenta" />
  </box>
  <Button label="Build again" autofocus onclick={() => (step = 0)} />
  <txt dim>Enter or a click starts the build again</txt>
</box>
