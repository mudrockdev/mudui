<script lang="ts">
  import { Tabs } from "mudui";

  const pages = {
    Overview: "3 services running, 1 stopped.",
    Logs: "09:41 web-1 restarted after a health check failed.",
    Settings: "Region: eu-west. Auto-deploy: on.",
  };
  type Page = keyof typeof pages;

  let page = $state<Page>("Overview");
</script>

<box padding="1 2" gap={1}>
  <Tabs items={Object.keys(pages) as Page[]} bind:value={page} autofocus />
  <box border="round" paddingX={1} height={3}>
    <txt>{pages[page]}</txt>
  </box>
  <txt dim>← → or 1–3 switch tabs, or click one</txt>
</box>
