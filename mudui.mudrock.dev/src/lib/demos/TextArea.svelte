<script lang="ts">
  import { TextArea } from "mudui";

  let notes = $state("Buy milk\nCall the bank");
  let saved = $state("");

  const lines = $derived(notes.split("\n").length);
</script>

<box padding="1 2" gap={1}>
  <box border="round" title="Notes" paddingX={1}>
    <TextArea
      bind:value={notes}
      height={4}
      lineNumbers
      placeholder="Write something…"
      autofocus
      onsubmit={(text) => (saved = text)}
    />
  </box>
  <txt>{lines} lines · {saved === notes ? "saved" : "not saved yet"}</txt>
  <txt dim>Type and use arrows to edit, ctrl+s or alt+Enter saves</txt>
</box>
