<script lang="ts">
  import { Checkbox } from "mudui";

  let newsletter = $state(true);
  let updates = $state(false);
  let terms = $state(false);
</script>

<box padding="1 2" gap={1}>
  <box>
    <Checkbox
      bind:checked={newsletter}
      label="Send me the newsletter"
      autofocus
    />
    <Checkbox bind:checked={updates} label="Tell me about product updates" />
    <Checkbox bind:checked={terms} label="I accept the terms" />
    <Checkbox label="Share my data with partners" disabled />
  </box>
  <txt color={terms ? "green" : "yellow"}>
    {terms ? "Ready to sign up" : "Accept the terms to continue"}
  </txt>
  <txt dim>Tab moves, Space, Enter or a click toggles a box</txt>
</box>
