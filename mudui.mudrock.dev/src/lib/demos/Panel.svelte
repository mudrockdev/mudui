<script lang="ts">
  import { Checkbox, Panel, TextInput } from "mudui";

  let name = $state("Ada Lovelace");
  let email = $state("ada@example.com");
  let newsletter = $state(true);
</script>

<box padding="1 2" gap={1}>
  <box row gap={2}>
    <Panel title="Profile" grow={1}>
      <TextInput bind:value={name} autofocus />
      <TextInput bind:value={email} />
    </Panel>
    <Panel title="Email" width={20}>
      <Checkbox bind:checked={newsletter} label="Newsletter" />
    </Panel>
  </box>
  <txt dim>Tab moves between fields; the panel with focus lights up</txt>
</box>
