<script lang="ts">
  import { Button } from "mudui";

  let presses = $state(0);
</script>

<box padding="1 2" gap={1}>
  <box row gap={2}>
    <Button
      label="Save"
      variant="primary"
      autofocus
      onclick={() => presses++}
    />
    <Button label="Delete" variant="danger" onclick={() => (presses = 0)} />
    <Button label="Disabled" disabled />
  </box>
  <txt>Pressed {presses} times</txt>
  <txt dim>Tab moves between buttons, Enter or a click presses one</txt>
</box>
