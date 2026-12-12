<script lang="ts">
  import { ScrollView } from "mudui";

  const events = Array.from({ length: 40 }, (_, i) => ({
    time: `09:${String(i).padStart(2, "0")}`,
    text: i % 7 === 3 ? "Build failed" : `Deployed version 1.${i}`,
  }));

  let offset = $state(0);
</script>

<box padding="1 2" gap={1}>
  <box border="round" title="Deploys" paddingX={1}>
    <ScrollView height={8} bind:offset>
      {#each events as event}
        <txt>
          <txt dim>{event.time}</txt>
          <txt color={event.text === "Build failed" ? "red" : undefined}
            >{event.text}</txt
          >
        </txt>
      {/each}
    </ScrollView>
  </box>
  <txt dim>
    Row {offset + 1} of {events.length}. Scroll with the wheel, or Tab then ↑ ↓
    PgUp PgDn
  </txt>
</box>
