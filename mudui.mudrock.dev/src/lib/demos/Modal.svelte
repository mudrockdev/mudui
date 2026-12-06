<script lang="ts">
  import { Button, Modal, TextInput } from "mudui";

  let name = $state("my-project");
  let draft = $state("");
  let open = $state(false);

  function edit() {
    draft = name;
    open = true;
  }

  function save() {
    name = draft.trim() || name;
    open = false;
  }
</script>

<box height="100%" padding="1 2" gap={1}>
  <txt>Project: <txt bold>{name}</txt></txt>
  <Button label="Rename" variant="primary" autofocus onclick={edit} />
  <txt dim>Enter opens the modal and saves the name, Escape closes it</txt>
  {#if open}
    <Modal title="Rename project" width={40} onclose={() => (open = false)}>
      <TextInput bind:value={draft} autofocus onsubmit={save} />
      <box row gap={2}>
        <Button label="Save" variant="primary" onclick={save} />
        <Button label="Cancel" onclick={() => (open = false)} />
      </box>
    </Modal>
  {/if}
</box>
