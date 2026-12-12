<script lang="ts">
  import { Tray, type TrayImage } from "../../src/lib/tray/index.ts";

  let {
    icon,
    clicks,
    errors,
  }: { icon: TrayImage; clicks: string[]; errors: Error[] } = $props();

  let paused = $state(false);
</script>

<box focusable autofocus onclick={() => (paused = !paused)}>
  <txt>{paused ? "paused" : "running"}</txt>
</box>
<Tray
  {icon}
  title="Tray app"
  tooltip={paused ? "Paused" : "Running"}
  onclick={() => clicks.push("icon")}
  onerror={(error) => errors.push(error)}
  menu={[
    {
      label: "Paused",
      checked: paused,
      onclick: () => (paused = !paused),
    },
  ]}
/>
