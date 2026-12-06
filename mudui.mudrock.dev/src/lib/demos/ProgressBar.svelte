<script lang="ts">
  import { Button, ProgressBar } from "mudui";

  const total = 48;
  let downloaded = $state(0);

  $effect(() => {
    const timer = setInterval(() => {
      downloaded = Math.min(total, downloaded + 0.8);
    }, 100);
    return () => clearInterval(timer);
  });
</script>

<box padding="1 2" gap={1}>
  <ProgressBar
    value={downloaded}
    max={total}
    label="mudui.tar.gz"
    showPercent
  />
  <txt>{downloaded.toFixed(1)} of {total} MB</txt>
  <Button label="Restart" autofocus onclick={() => (downloaded = 0)} />
  <txt dim>Enter or a click restarts the download</txt>
</box>
