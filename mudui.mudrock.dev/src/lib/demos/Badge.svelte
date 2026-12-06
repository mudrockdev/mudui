<script lang="ts">
  import { Badge, Button } from "mudui";

  type Status = "live" | "building" | "failed";

  const colors: Record<Status, string> = {
    live: "green",
    building: "yellow",
    failed: "red",
  };

  let services = $state<{ name: string; status: Status }[]>([
    { name: "api", status: "live" },
    { name: "web", status: "building" },
    { name: "worker", status: "failed" },
  ]);

  function redeploy(service: { status: Status }) {
    service.status = "building";
    setTimeout(() => (service.status = "live"), 2000);
  }
</script>

<box padding="1 2" gap={1}>
  {#each services as service (service.name)}
    <box row>
      <txt width={10}>{service.name}</txt>
      <box width={12}>
        <Badge label={service.status} color={colors[service.status]} />
      </box>
      <Button
        label="Redeploy"
        autofocus={service.name === "api"}
        onclick={() => redeploy(service)}
      />
    </box>
  {/each}
  <txt dim>Tab moves between buttons, Enter or a click redeploys</txt>
</box>
