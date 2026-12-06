<script lang="ts">
  import { Box, Text } from "mudui";
</script>

<Box padding="1 2" gap={1}>
  <Box row border="round" title="web-1" paddingX={1} gap={2}>
    <Text bold>Status</Text>
    <Box grow={1} />
    <Text color="green">running</Text>
  </Box>
  <Box row gap={1}>
    <Box grow={1} border="single" paddingX={1}>
      <Text dim>CPU</Text>
      <Text bold>42%</Text>
    </Box>
    <Box grow={1} border="single" paddingX={1}>
      <Text dim>Memory</Text>
      <Text bold>3.1 GB</Text>
    </Box>
    <Box grow={1} border="single" paddingX={1}>
      <Text dim>Uptime</Text>
      <Text bold>12 days</Text>
    </Box>
  </Box>
</Box>
