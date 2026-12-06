<script lang="ts">
  import { Sparkline } from "mudui";

  let cpu = $state([
    22, 25, 31, 28, 40, 52, 47, 38, 35, 41, 56, 63, 58, 44, 39, 42, 50, 61, 55,
    48,
  ]);
  let requests = $state([
    120, 135, 128, 160, 190, 175, 210, 240, 225, 260, 250, 280, 300, 290, 310,
    295, 320, 340, 330, 350,
  ]);

  /** A step up or down from the last value, kept between `low` and `high` */
  function next(values: number[], step: number, low: number, high: number) {
    const value = values.at(-1)! + Math.round((Math.random() - 0.5) * 2 * step);
    return [...values.slice(-29), Math.max(low, Math.min(high, value))];
  }

  $effect(() => {
    const timer = setInterval(() => {
      cpu = next(cpu, 10, 5, 95);
      requests = next(requests, 25, 50, 600);
    }, 500);
    return () => clearInterval(timer);
  });
</script>

<box padding="1 2" gap={1}>
  <box row gap={2}>
    <txt width={8}>CPU</txt>
    <Sparkline data={cpu} width={20} min={0} max={100} />
    <txt>{cpu.at(-1)}%</txt>
  </box>
  <box row gap={2}>
    <txt width={8}>Requests</txt>
    <Sparkline data={requests} width={20} color="green" />
    <txt>{requests.at(-1)} per second</txt>
  </box>
</box>
