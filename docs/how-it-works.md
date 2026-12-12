# How it works

```
 .svelte ──(Bun plugin: compile with experimental.customRenderer)──▶ JS that calls the mudui renderer
                                                                       │
 svelte/renderer createRenderer({...})  ◀──────────────────────────────┘
   src/lib/renderer/index.ts: createElement, insert, setAttribute, addEventListener, ...
   src/lib/renderer/nodes.ts: TElement / TText / TComment / TFragment tree, notifies the root on change
                                                                       │
 runtime/app.ts: on change, schedule a frame (≤ fps)                   ▼
   layout.ts ─ flexbox-like layout in whole cells (grow/shrink, align, justify, absolute, scroll)
   paint.ts ── paint into a Screen (cells: grapheme, width, fg, bg, attributes), clipping;
               images become half blocks (renderer/image.ts)
   screen.ts ─ diff against the previous frame → cursor moves + SGR sequences
   graphics.ts  images nothing covers: blank their cells, then draw them with
               kitty, sixel or iTerm2 graphics after the diff
   input.ts ── raw stdin → keys, SGR mouse, bracketed paste → DOM-like events through the tree
```

The plugin (`mudui/plugin`) sets `experimental.customRenderer` to the absolute path of the renderer module, so every component, including mudui's own, imports the same renderer instance. `mount(App, { target, renderer })` from `svelte` does the rest.
