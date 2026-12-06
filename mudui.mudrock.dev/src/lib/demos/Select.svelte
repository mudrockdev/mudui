<script lang="ts">
  import { Select } from "mudui";

  let region = $state("eu-west");
  let deployedTo = $state("");

  const regions = [
    { label: "Europe (Ireland)", value: "eu-west", hint: "eu-west" },
    { label: "Europe (Frankfurt)", value: "eu-central", hint: "eu-central" },
    { label: "US East (Virginia)", value: "us-east", hint: "us-east" },
    { label: "US West (Oregon)", value: "us-west", hint: "us-west" },
    { label: "Asia (Tokyo)", value: "ap-north", hint: "full", disabled: true },
    { label: "Asia (Singapore)", value: "ap-south", hint: "ap-south" },
    { label: "South America (São Paulo)", value: "sa-east", hint: "sa-east" },
  ];
</script>

<box padding="1 2" gap={1}>
  <box border="round" title="Region" width={46} paddingX={1}>
    <Select
      items={regions}
      bind:value={region}
      height={5}
      autofocus
      onselect={(value) => (deployedTo = value)}
    />
  </box>
  <txt>Highlighted: {region} · deployed to: {deployedTo || "nowhere yet"}</txt>
  <txt dim>↑ ↓ move, Enter or a click deploys to the region</txt>
</box>
