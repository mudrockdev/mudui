import { catalog } from "#lib/catalog/index.ts";
import { highlight } from "#lib/server/highlight.ts";
import type { PageServerLoad } from "./$types";

/** The demos' source code, shown next to each demo */
const sources = import.meta.glob<string>("/src/lib/demos/*.svelte", {
  query: "?raw",
  import: "default",
  eager: true,
});

// Runs while the site is prerendered, so the page ships plain HTML
export const load: PageServerLoad = async () => {
  const code: Record<string, string> = {};
  for (const entry of catalog) {
    const source = sources[`/src/lib/demos/${entry.demo}.svelte`];
    if (source === undefined)
      throw new Error(`There is no demo called ${entry.demo}.svelte`);
    code[entry.demo] = await highlight(source, "svelte");
  }
  return { code, usage: await highlight(usage, "svelte") };
};

const usage = `
<script lang="ts">
  import { Panel, Button } from "mudui";
</script>

<Panel title="Hello">
  <Button label="Press me" onclick={() => console.log("pressed")} />
</Panel>`;
