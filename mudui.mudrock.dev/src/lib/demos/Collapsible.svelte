<script lang="ts">
  import { Collapsible } from "mudui";
</script>

<box padding="1 2" gap={1}>
  <box>
    <Collapsible title="What is mudui?" open autofocus>
      <txt>A terminal renderer and UI kit for Svelte 5.</txt>
    </Collapsible>
    <Collapsible title="Does it need Bun?">
      <txt>Yes. It runs on Bun and compiles components with a Bun plugin.</txt>
    </Collapsible>
    <Collapsible title="Can I test my app?">
      <txt>Yes. mudui/testing renders components headless.</txt>
    </Collapsible>
  </box>
  <txt dim>Tab moves between headers; Enter, ← → or a click toggles one</txt>
</box>
