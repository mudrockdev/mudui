<script lang="ts">
  import CodeWindow from "#lib/components/CodeWindow.svelte";
  import LiveTerminal from "#lib/components/LiveTerminal.svelte";
  import TerminalWindow from "#lib/components/TerminalWindow.svelte";
  import { apiLink, catalog, catalogByGroup } from "#lib/catalog/index.ts";
  import { demoLoaders } from "#lib/demos.ts";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  /** Splits text on `backticks` into plain and code parts */
  function withCode(text: string): Array<{ code: boolean; text: string }> {
    return text
      .split("`")
      .map((part, i) => ({ code: i % 2 === 1, text: part }));
  }
</script>

<svelte:head>
  <title>Components · mudui</title>
  <meta
    name="description"
    content="Every ready-made mudui component, running live in the browser, with the code that uses it."
  />
</svelte:head>

<section class="site-container pt-16 pb-12 sm:pt-20">
  <h1 class="text-4xl font-bold tracking-tight sm:text-5xl">Components</h1>
  <div class="mt-6 flex flex-col gap-8 xl:flex-row xl:items-start">
    <div class="max-w-prose space-y-4 text-lg text-base-content/70">
      <p>
        mudui comes with {catalog.length} ready-made components. Import them from
        <code class="font-mono text-base-content">"mudui"</code> and use them like
        any other Svelte component.
      </p>
      <p>
        The demos below are live. They run the same mudui code that runs in a
        terminal, and draw its output on this page. Click a demo to use it with
        the keyboard and mouse. While a demo has focus it gets every key, Tab
        included: press Escape and then Tab to leave it.
      </p>
    </div>
    <CodeWindow
      title="App.svelte"
      html={data.usage}
      class="xl:w-[36rem] xl:shrink-0"
    />
  </div>
</section>

<div class="site-container flex gap-12 pb-24">
  <nav aria-label="Components" class="hidden w-48 shrink-0 lg:block">
    <div class="sticky top-24 max-h-[calc(100dvh-7rem)] overflow-y-auto pe-2">
      {#each catalogByGroup as { group, entries } (group)}
        <p
          class="mt-6 mb-2 text-xs font-semibold tracking-wide text-base-content/60 uppercase first:mt-0"
        >
          {group}
        </p>
        <ul class="space-y-1">
          {#each entries as entry (entry.name)}
            <li>
              <a
                class="block font-mono text-sm hover:text-primary"
                href="#{entry.name}"
              >
                {entry.name}
              </a>
            </li>
          {/each}
        </ul>
      {/each}
    </div>
  </nav>

  <div class="min-w-0 grow space-y-20">
    {#each catalogByGroup as { group, entries } (group)}
      <section aria-labelledby="group-{group}" class="space-y-16">
        <h2
          id="group-{group}"
          class="border-b border-base-300 pb-2 text-2xl font-bold"
        >
          {group}
        </h2>

        {#each entries as entry (entry.name)}
          <article id={entry.name} class="scroll-mt-24">
            <div
              class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2"
            >
              <h3 class="font-mono text-xl font-bold">
                <a href="#{entry.name}" class="hover:text-primary"
                  >{entry.name}</a
                >
              </h3>
              <a
                class="link text-sm link-hover"
                href={apiLink(entry)}
                data-sveltekit-reload
              >
                Props in the API reference
              </a>
            </div>
            <!-- One line, so no stray spaces end up around the code parts -->
            <p class="mt-3 max-w-prose text-base-content/80">
              {#each withCode(entry.description) as part, i (i)}{#if part.code}<code
                    class="font-mono text-[0.9em] text-base-content"
                    >{part.text}</code
                  >{:else}{part.text}{/if}{/each}
            </p>

            <div class="mt-6 flex flex-col gap-6 2xl:flex-row 2xl:items-start">
              <div class="min-w-0 2xl:w-1/2">
                <TerminalWindow title="{entry.name} demo">
                  <LiveTerminal
                    load={demoLoaders[entry.demo]!}
                    width={entry.width}
                    height={entry.height}
                    label="A live demo of {entry.name}"
                  />
                </TerminalWindow>
                {#if entry.tryIt}
                  <p class="mt-3 text-sm text-base-content/70">
                    <span class="font-semibold text-base-content">Try it:</span>
                    {entry.tryIt}
                  </p>
                {/if}
              </div>
              <CodeWindow
                title="{entry.demo}.svelte"
                html={data.code[entry.demo]!}
                class="min-w-0 2xl:w-1/2"
              />
            </div>
          </article>
        {/each}
      </section>
    {/each}
  </div>
</div>
