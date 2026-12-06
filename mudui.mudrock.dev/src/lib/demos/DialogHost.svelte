<script lang="ts">
  import { Button, DialogHost, useDialog } from "mudui";

  const dialog = useDialog();
  let files = $state(["notes.md", "budget.csv", "photo.png"]);

  async function rename(index: number) {
    const name = await dialog.prompt("New name", { initial: files[index] });
    if (name) files[index] = name;
  }

  async function remove(index: number) {
    const sure = await dialog.confirm(`Delete ${files[index]}?`, {
      confirmLabel: "Delete",
      danger: true,
    });
    if (sure) files.splice(index, 1);
  }
</script>

<box height="100%" padding="1 2" gap={1}>
  {#each files as file, index}
    <box row gap={2}>
      <txt width={12}>{file}</txt>
      <Button
        label="Rename"
        autofocus={index === 0}
        onclick={() => rename(index)}
      />
      <Button label="Delete" variant="danger" onclick={() => remove(index)} />
    </box>
  {:else}
    <txt dim>No files left</txt>
  {/each}
  <txt dim>Tab picks a button, Enter opens its dialog, Escape cancels</txt>
  <DialogHost width={44} />
</box>
