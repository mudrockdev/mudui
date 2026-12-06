<script lang="ts">
  import { Button, Toaster, useToast } from "mudui";

  const toast = useToast();

  function upload() {
    toast.error("Could not reach the server", { title: "Upload failed" });
  }
</script>

<box height="100%" padding="1 2 0 2" gap={1}>
  <box row gap={2}>
    <Button
      label="Save"
      variant="primary"
      autofocus
      onclick={() => toast.success("Saved")}
    />
    <Button
      label="Sync"
      onclick={() => toast("Syncing 12 files", { title: "Sync started" })}
    />
    <Button label="Upload" variant="danger" onclick={upload} />
  </box>
  <box grow={1}></box>
  <txt dim>Tab and Enter show toasts, a click on a toast dismisses it</txt>
  <Toaster width={34} />
</box>
