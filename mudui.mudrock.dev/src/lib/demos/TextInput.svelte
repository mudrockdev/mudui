<script lang="ts">
  import { TextInput } from "mudui";

  let name = $state("");
  let password = $state("");
  let message = $state("Not signed in");
</script>

<box padding="1 2" gap={1}>
  <box row gap={1}>
    <txt width={10}>Name</txt>
    <TextInput
      bind:value={name}
      placeholder="Ada Lovelace"
      width={28}
      autofocus
    />
  </box>
  <box row gap={1}>
    <txt width={10}>Password</txt>
    <TextInput
      bind:value={password}
      mask="•"
      maxLength={32}
      placeholder="at least 8 characters"
      width={28}
      onsubmit={() => (message = `Signed in as ${name || "nobody"}`)}
    />
  </box>
  <txt>{message} · password is {password.length} characters long</txt>
  <txt dim>Type to edit, Tab moves to Password, Enter there signs you in</txt>
</box>
