<script lang="ts">
  import { Combobox } from "mudui";

  let language = $state<string>();

  const languages = [
    "TypeScript",
    "JavaScript",
    "Python",
    "Rust",
    "Go",
    "Kotlin",
    "Swift",
    "Haskell",
    "Elixir",
    "Clojure",
    "Zig",
    "OCaml",
  ];
</script>

<box padding="1 2" gap={1}>
  <box border="round" title="Language" width={36} paddingX={1}>
    <Combobox
      items={languages}
      bind:value={language}
      placeholder="Type to search…"
      height={5}
      autofocus
    />
  </box>
  <txt>Chosen: {language ?? "nothing yet"}</txt>
  <txt dim>Type to filter, arrows move, Enter chooses, Escape clears</txt>
</box>
