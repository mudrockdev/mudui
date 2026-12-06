<script lang="ts">
  import { RadioGroup } from "mudui";

  let size = $state("medium");
  let delivery = $state("standard");
</script>

<box padding="1 2" gap={1}>
  <box row gap={1}>
    <txt bold width={10}>Size</txt>
    <RadioGroup
      bind:value={size}
      items={["small", "medium", "large"]}
      direction="row"
      autofocus
    />
  </box>
  <box row gap={1}>
    <txt bold width={10}>Delivery</txt>
    <RadioGroup
      bind:value={delivery}
      items={[
        { label: "Standard (3–5 days)", value: "standard" },
        { label: "Express (next day)", value: "express" },
        { label: "Drone (sold out)", value: "drone", disabled: true },
      ]}
    />
  </box>
  <txt>One {size} coffee, {delivery} delivery</txt>
  <txt dim>Arrow keys or a click choose, Tab moves to the next group</txt>
</box>
