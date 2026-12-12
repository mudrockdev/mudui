<script lang="ts">
  import TerminalScreen from "#lib/components/TerminalScreen.svelte";
  import TerminalWindow from "#lib/components/TerminalWindow.svelte";
  import { gallery } from "#lib/gallery.ts";
  import { links } from "#lib/links.ts";
</script>

<svelte:head>
  <title>Gallery · mudui</title>
  <meta
    name="description"
    content="Terminal apps built with mudui and Svelte 5."
  />
</svelte:head>

<section class="site-container py-16 sm:py-24">
  <h1 class="text-4xl font-bold tracking-tight">Gallery</h1>
  <p class="mt-4 max-w-prose text-lg text-base-content/70">
    Terminal apps built with mudui. Each picture is the app's real output.
  </p>

  <ul class="mt-12 grid gap-8 lg:grid-cols-2 2xl:grid-cols-3">
    {#each gallery as item (item.title)}
      <li class="card border border-base-300 bg-base-100">
        {#if item.screen || item.image}
          <figure class="p-4 pb-0">
            {#if item.screen}
              <TerminalWindow class="w-full" title={item.title}>
                <TerminalScreen
                  screen={item.screen}
                  label="Screenshot of {item.title}"
                />
              </TerminalWindow>
            {:else}
              <img
                src={item.image}
                alt="Screenshot of {item.title}"
                class="w-full rounded-box border border-base-300"
                loading="lazy"
              />
            {/if}
          </figure>
        {:else if item.install}
          <div class="p-4 pb-0">
            <TerminalWindow class="w-full" title="Install {item.title}">
              <pre class="overflow-x-auto p-4 font-mono text-sm"><span
                  style:color="var(--term-8)">$</span
                > {item.install}</pre>
            </TerminalWindow>
          </div>
        {/if}
        <div class="card-body">
          <h2 class="card-title text-xl">
            <a href={item.href} rel="external" class="link link-hover"
              >{item.title}</a
            >
          </h2>
          <p class="text-base-content/70">{item.description}</p>
          {#if item.tags?.length}
            <ul class="mt-2 flex flex-wrap gap-2" aria-label="Components used">
              {#each item.tags as tag (tag)}
                <li class="badge font-mono badge-ghost badge-sm">{tag}</li>
              {/each}
            </ul>
          {/if}
        </div>
      </li>
    {/each}
    <li
      class="card border border-dashed border-base-300 bg-base-100/50 p-8 text-center lg:min-h-80"
    >
      <div class="m-auto max-w-sm">
        <h2 class="text-xl font-semibold">Built something with mudui?</h2>
        <p class="mt-2 text-base-content/70">
          We'd like to show it here. Open an issue on GitHub with a link and a
          screenshot.
        </p>
        <a
          href="{links.github}/issues/new"
          rel="external"
          class="btn mt-6 btn-outline"
        >
          Share your app
        </a>
      </div>
    </li>
  </ul>
</section>
