<script lang="ts">
  import { Scrollbar, useInput, type WheelEvent } from "mudui";

  const files = Array.from({ length: 30 }, (_, i) => `report-${i + 1}.csv`);
  const visible = 8;
  let offset = $state(0);

  function scroll(to: number) {
    offset = Math.max(0, Math.min(files.length - visible, to));
  }

  useInput((event) => {
    if (event.key === "ArrowDown") scroll(offset + 1);
    else if (event.key === "ArrowUp") scroll(offset - 1);
  });
</script>

<box padding="1 2" gap={1}>
  <box
    row
    width={30}
    border="round"
    paddingLeft={1}
    onwheel={(event: WheelEvent) => scroll(offset + event.deltaY)}
  >
    <box grow={1}>
      {#each files.slice(offset, offset + visible) as file}
        <txt>{file}</txt>
      {/each}
    </box>
    <Scrollbar total={files.length} {visible} {offset} height={visible} />
  </box>
  <txt dim>↑ ↓ or the mouse wheel scroll the list</txt>
</box>
