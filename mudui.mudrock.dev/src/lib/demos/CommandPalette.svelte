<script lang="ts">
  import { Button, CommandPalette, useInput, type Command } from "mudui";

  const colours = ["white", "cyan", "green", "magenta"];
  let count = $state(0);
  let bold = $state(false);
  let colour = $state(0);
  let open = $state(false);

  const commands: Command[] = [
    { group: "Counter", label: "Add one", shortcut: "+", run: () => count++ },
    { group: "Counter", label: "Reset", run: () => (count = 0) },
    { group: "Text", label: "Toggle bold", run: () => (bold = !bold) },
    { group: "Text", label: "Next colour", run: nextColour },
  ];

  function nextColour() {
    colour = (colour + 1) % colours.length;
  }

  // the shortcut shown in the palette; the open palette keeps keys from reaching it
  useInput((event) => {
    if (event.key === "+") count++;
  });
</script>

<box height="100%" padding="1 2" gap={1}>
  <txt {bold} color={colours[colour]}>Count: {count}</txt>
  <Button
    label="Open palette"
    variant="primary"
    autofocus
    onclick={() => (open = true)}
  />
  <txt dim>Enter opens the palette and runs a command, + adds one</txt>
  {#if open}
    <CommandPalette {commands} onclose={() => (open = false)} />
  {/if}
</box>
