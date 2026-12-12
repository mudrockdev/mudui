<!--
  Draws a captured mudui frame (see src/lib/screens.ts) as coloured text.

  Box-drawing and other symbols often come from a fallback font with a
  different width, which would break the borders. So every character outside
  plain ASCII is put in its own box exactly one cell wide (two for wide
  characters), and the grid stays aligned whatever font the browser uses.
-->
<script lang="ts">
  import type { CellColor, Run, ScreenData } from "#lib/screens.ts";

  interface Props {
    screen: ScreenData;
    /** Describes the picture for screen readers */
    label: string;
  }

  let { screen, label }: Props = $props();

  function css(color: CellColor | undefined): string | undefined {
    if (color === undefined) return undefined;
    return typeof color === "number" ? `var(--term-${color})` : color;
  }

  function style(run: Run): string {
    let fg = css(run.fg) ?? "var(--term-fg)";
    let bg = css(run.bg);
    if (run.inverse) [fg, bg] = [bg ?? "var(--term-bg)", fg];
    if (run.dim) fg = `color-mix(in srgb, ${fg} 55%, transparent)`;
    const lines = [
      run.underline && "underline",
      run.strike && "line-through",
    ].filter(Boolean);
    return [
      `color: ${fg}`,
      bg && `background: ${bg}`,
      run.bold && "font-weight: 700",
      run.italic && "font-style: italic",
      lines.length && `text-decoration: ${lines.join(" ")}`,
    ]
      .filter(Boolean)
      .join("; ");
  }

  /**
   * A part of a run. `text` is plain ASCII, which the font draws one cell
   * wide. `cell` and `wide` are single characters that get a box one or two
   * cells wide.
   */
  interface Piece {
    kind: "text" | "cell" | "wide";
    text: string;
  }

  const graphemes = new Intl.Segmenter();

  function pieces(run: Run): Piece[] {
    if (run.wide) return [{ kind: "wide", text: run.text }];
    const result: Piece[] = [];
    for (const { segment } of graphemes.segment(run.text)) {
      const isAscii = segment.length === 1 && segment.charCodeAt(0) <= 0x7e;
      const last = result.at(-1);
      if (isAscii && last?.kind === "text") last.text += segment;
      else result.push({ kind: isAscii ? "text" : "cell", text: segment });
    }
    return result;
  }
</script>

<!-- Each row is on one line: whitespace between the tags would show up in the frame. -->
<!-- The font shrinks to fit the frame in its container (a monospace cell is
     about 0.6em wide), down to a thumbnail size; below that it scrolls. -->
<div
  role="img"
  aria-label={label}
  class="@container overflow-x-auto"
  style:background="var(--term-bg)"
>
  <div
    data-terminal-grid
    class="p-4 font-mono leading-[1.2]"
    style:color="var(--term-fg)"
    style:font-size="clamp(0.3rem, (100cqw - 2rem) / {screen.width * 0.61},
    0.9375rem)"
    style:min-width="calc({screen.width}ch + 2rem)"
    aria-hidden="true"
  >
    {#each screen.rows as row, y (y)}
      <div class="h-[1lh] whitespace-pre">
        {#each row as run, x (x)}<span style={style(run)}
            >{#each pieces(run) as piece, i (i)}{#if piece.kind === "text"}{piece.text}{:else}<span
                  class={[
                    "inline-block text-center",
                    piece.kind === "wide" ? "w-[2ch]" : "w-[1ch]",
                  ]}>{piece.text}</span
                >{/if}{/each}</span
          >{/each}
      </div>
    {/each}
  </div>
</div>
