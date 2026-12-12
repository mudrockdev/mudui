<script lang="ts">
  import { MultiSelect } from "mudui";

  let toppings = $state(["cheese"]);
  let ordered = $state(false);
</script>

<box padding="1 2" gap={1}>
  <box border="round" title="Toppings" width={38} paddingX={1}>
    <MultiSelect
      bind:value={toppings}
      items={[
        { label: "Cheese", value: "cheese", hint: "free" },
        { label: "Mushrooms", value: "mushrooms", hint: "+£1" },
        { label: "Olives", value: "olives", hint: "+£1" },
        { label: "Peppers", value: "peppers", hint: "+£1" },
        { label: "Pineapple", value: "pineapple", disabled: true },
      ]}
      autofocus
      onchange={() => (ordered = false)}
      onsubmit={() => (ordered = true)}
    />
  </box>
  <txt>{ordered ? "Ordered" : "Chosen"}: {toppings.join(", ") || "nothing"}</txt
  >
  <txt dim>↑ ↓ move, Space toggles, a toggles all, Enter orders</txt>
</box>
