<script lang="ts">
  import { BarChart } from "mudui";

  const sales = [
    { label: "January", value: 4200 },
    { label: "February", value: 3800 },
    { label: "March", value: 5100 },
    { label: "April", value: 6400 },
    { label: "May", value: 5900 },
    { label: "June", value: 7300, color: "green" },
  ];
</script>

<box padding="1 2" gap={1}>
  <txt bold>Sales per month</txt>
  <BarChart
    data={sales}
    format={(value) => `£${value.toLocaleString("en-GB")}`}
  />
</box>
