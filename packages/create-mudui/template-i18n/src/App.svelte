<script lang="ts">
  import { Button, KeyHints, Panel, useApp, useInput } from "mudui";
  import { m } from "./paraglide/messages.js";
  import { getLocale, locales, setLocale } from "./paraglide/runtime.js";

  let { step = 1 }: { step?: number } = $props();

  const app = useApp();
  let count = $state(0);

  /** Switches to the next language in project.inlang/settings.json */
  function nextLanguage() {
    const index = locales.indexOf(getLocale());
    setLocale(locales[(index + 1) % locales.length]);
  }

  useInput((event) => {
    if (event.is("q")) app.exit();
    else if (event.is("l")) nextLanguage();
  });
</script>

<box padding="1 2" gap={1}>
  <Panel title={m.counter_title()} width={32}>
    <txt>{m.count()} <txt bold color="cyan">{count}</txt></txt>
    <Button
      label={m.increment()}
      variant="primary"
      autofocus
      onclick={() => (count += step)}
    />
  </Panel>
  <KeyHints
    hints={{
      enter: m.hint_increment(),
      l: m.hint_language(),
      q: m.hint_quit(),
    }}
  />
</box>
