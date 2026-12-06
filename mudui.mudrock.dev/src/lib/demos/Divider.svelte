<script lang="ts">
  import { Divider } from "mudui";
</script>

<box padding="1 2" gap={1}>
  <Divider title="Order #1042" />
  <box row gap={2}>
    <box grow={1}>
      <txt dim>Ship to</txt>
      <txt>Ada Lovelace</txt>
      <txt>12 St James's Square</txt>
    </box>
    <Divider vertical />
    <box grow={1}>
      <txt dim>Payment</txt>
      <txt>Visa ending 4242</txt>
      <txt>£113.00</txt>
    </box>
  </box>
  <Divider />
</box>
