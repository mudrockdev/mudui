<script lang="ts">
  import { Box, Text } from "mudui";

  const path = "/home/ada/projects/mudui/src/lib/components/Text.svelte";
</script>

<Box padding="1 2" gap={1}>
  <Text>
    Text can be <Text bold>bold</Text>, <Text italic>italic</Text>,
    <Text underline>underlined</Text>, <Text strike>struck</Text> or
    <Text color="cyan">coloured</Text>, even in the middle of a line.
  </Text>
  <Text wrap="truncate-middle" color="yellow">{path}</Text>
  <Text textAlign="right" dim>Saved 2 minutes ago</Text>
</Box>
