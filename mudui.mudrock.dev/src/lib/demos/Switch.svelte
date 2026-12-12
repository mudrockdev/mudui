<script lang="ts">
  import { Switch } from "mudui";

  let wifi = $state(true);
  let bluetooth = $state(false);
  let airplane = $state(false);

  const radios = $derived(
    [wifi && "Wi-Fi", bluetooth && "Bluetooth"].filter(Boolean).join(", "),
  );

  function setAirplane(on: boolean) {
    if (on) wifi = bluetooth = false;
  }
</script>

<box padding="1 2" gap={1}>
  <box>
    <Switch bind:checked={wifi} label="Wi-Fi" autofocus />
    <Switch bind:checked={bluetooth} label="Bluetooth" />
    <Switch
      bind:checked={airplane}
      label="Airplane mode"
      onchange={setAirplane}
    />
  </box>
  <txt>Radios on: {radios || "none"}</txt>
  <txt dim
    >Tab moves, Space or a click flips a switch, ← → turn it off or on</txt
  >
</box>
