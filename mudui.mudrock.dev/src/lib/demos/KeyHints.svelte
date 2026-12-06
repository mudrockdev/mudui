<script lang="ts">
  import { KeyHints, useInput } from "mudui";

  let lastKey = $state("none");

  useInput((event) => {
    if (["n", "e", "d", "?", "/"].includes(event.key)) lastKey = event.key;
  });
</script>

<box padding="1 2" gap={1}>
  <txt>Last hint pressed: {lastKey}</txt>
  <KeyHints
    hints={{ n: "new", e: "edit", d: "delete", "?": "help", "/": "search" }}
  />
  <txt dim>Press n, e, d, ? or / to try a hint</txt>
</box>
