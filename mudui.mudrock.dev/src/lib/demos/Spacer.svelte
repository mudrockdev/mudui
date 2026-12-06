<script lang="ts">
  import { Spacer } from "mudui";
</script>

<box padding="1 2" gap={1}>
  <box row bg="blue" color="white" paddingX={1}>
    <txt bold>mudui</txt>
    <Spacer size={2} />
    <txt>main.ts</txt>
    <Spacer />
    <txt>Ln 12, Col 4</txt>
  </box>
  <box row>
    <txt>Left</txt>
    <Spacer />
    <txt>Middle</txt>
    <Spacer />
    <txt>Right</txt>
  </box>
</box>
