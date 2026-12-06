<script lang="ts">
  import { Slider } from "mudui";

  let volume = $state(60);
  let treble = $state(0);

  // padded to one width, so the tracks line up and don't move as values change
  const percent = (value: number) => `${value}%`.padStart(6);
  const decibels = (value: number) =>
    `${value > 0 ? "+" : ""}${value} dB`.padStart(6);
</script>

<box padding="1 2" gap={1}>
  <box width={48}>
    <Slider
      bind:value={volume}
      label="Volume"
      step={5}
      format={percent}
      autofocus
    />
    <Slider
      bind:value={treble}
      label="Treble"
      min={-12}
      max={12}
      format={decibels}
    />
  </box>
  <txt>
    {volume === 0 ? "Muted" : `Playing at ${volume}%`}, treble {treble} dB
  </txt>
  <txt dim>Tab moves, arrows step, PageUp and PageDown jump</txt>
</box>
