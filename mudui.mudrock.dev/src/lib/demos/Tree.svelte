<script lang="ts">
  import { Tree, type TreeNode } from "mudui";

  const files: TreeNode[] = [
    {
      id: "src",
      label: "src",
      children: [
        { id: "src/app.ts", label: "app.ts", hint: "2 KB" },
        {
          id: "src/routes",
          label: "routes",
          children: [
            {
              id: "src/routes/home.svelte",
              label: "home.svelte",
              hint: "4 KB",
            },
            {
              id: "src/routes/about.svelte",
              label: "about.svelte",
              hint: "6 KB",
            },
          ],
        },
      ],
    },
    {
      id: "tests",
      label: "tests",
      children: [
        { id: "tests/app.test.ts", label: "app.test.ts", hint: "3 KB" },
      ],
    },
    { id: "package.json", label: "package.json", hint: "1 KB" },
  ];

  let expanded = $state(["src"]);
  let selected = $state("nothing yet");
</script>

<box padding="1 2" gap={1}>
  <box width={30}>
    <Tree
      nodes={files}
      bind:expanded
      height={7}
      autofocus
      onselect={(node) => (selected = node.id)}
    />
  </box>
  <txt>Selected: {selected}</txt>
  <txt dim>Arrow keys move and open folders, Enter selects</txt>
</box>
