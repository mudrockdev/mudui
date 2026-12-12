import { highlight } from "#lib/server/highlight.ts";
import type { PageServerLoad } from "./$types";

const counter = `
<script lang="ts">
  import { Button, Panel } from "mudui";

  let count = $state(0);
</script>

<Panel title="Counter" width={30}>
  <txt>Count: <txt bold color="cyan">{count}</txt></txt>
  <Button label="Increment" variant="primary"
          autofocus onclick={() => count++} />
  <txt dim>q to quit</txt>
</Panel>`;

const main = `
import { render } from "mudui";
import Counter from "./Counter.svelte";

const app = render(Counter);
await app.waitUntilExit();`;

// Runs while the site is prerendered, so the page ships plain HTML
export const load: PageServerLoad = async () => ({
  counter: await highlight(counter, "svelte"),
  main: await highlight(main, "typescript"),
});
