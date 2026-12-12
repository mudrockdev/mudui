<script lang="ts">
  import CodeWindow from "#lib/components/CodeWindow.svelte";
  import TerminalScreen from "#lib/components/TerminalScreen.svelte";
  import TerminalWindow from "#lib/components/TerminalWindow.svelte";
  import { links } from "#lib/links.ts";
  import { screens } from "#lib/screens.ts";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  const createCommand = "bun create mudui my-app";

  const features = [
    {
      title: "Plain Svelte 5",
      text: "Runes, snippets, {#each}, {#if}, context and attachments all work. There is no new framework to learn.",
    },
    {
      title: "Real layout",
      text: "A flexbox-like layout engine that works in whole terminal cells: grow, shrink, align, justify and scroll.",
    },
    {
      title: "Fast redraws",
      text: "Each frame is compared with the last one, and only the cells that changed are written to the terminal.",
    },
    {
      title: "Over 30 components",
      text: "Panels, tabs, tables, trees, text inputs, selects, modals, toasts, a command palette, charts and more.",
      href: "/components",
      link: "Try them in the browser",
    },
    {
      title: "Keyboard and mouse",
      text: "Tab moves the focus. Key, click, wheel and paste events bubble through the tree, as they do in the DOM.",
    },
    {
      title: "Easy to test",
      text: "mudui/testing renders into a virtual terminal, so a unit test can press keys and check what is on screen.",
    },
  ];

  let copied = $state(false);

  async function copyCreateCommand() {
    await navigator.clipboard.writeText(createCommand);
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }
</script>

<svelte:head>
  <title>mudui: terminal apps with Svelte 5</title>
  <meta
    name="description"
    content="mudui is a terminal renderer and UI kit for Svelte 5. Write ordinary Svelte components and draw them in the terminal."
  />
</svelte:head>

<!-- Introduction. On wide screens the text and the terminal sit side by side. -->
<section
  class="site-container flex flex-col gap-16 pt-16 pb-24 sm:pt-24 xl:flex-row xl:items-center xl:gap-12"
>
  <div class="xl:w-[40rem] xl:shrink-0">
    <p class="badge font-mono badge-outline badge-primary">
      Svelte 5 · Bun · MIT
    </p>
    <h1
      class="mt-6 max-w-3xl text-4xl leading-[1.1] font-bold tracking-tight sm:text-5xl"
    >
      Build terminal apps with <span class="text-primary">Svelte</span>
    </h1>
    <p class="mt-6 max-w-prose text-lg text-base-content/70">
      mudui is a terminal renderer and UI kit for Svelte 5. You write ordinary
      Svelte components, and mudui lays them out and draws them in the terminal.
      It is built on Svelte's custom renderer API and runs on Bun.
    </p>

    <div class="mt-8 flex flex-wrap items-center gap-3">
      <a href={links.quickStart} class="btn btn-primary" rel="external"
        >Read the quick start</a
      >
      <button
        type="button"
        onclick={copyCreateCommand}
        class="btn font-mono font-normal btn-outline"
        aria-label="Copy the command {createCommand}"
      >
        <span class="text-primary" aria-hidden="true">$</span>
        {createCommand}
        <span class="text-xs text-base-content/60" aria-live="polite">
          {copied ? "Copied" : "Copy"}
        </span>
      </button>
      <a href={links.api} class="btn btn-ghost" data-sveltekit-reload
        >API reference</a
      >
    </div>
  </div>

  <TerminalWindow class="min-w-0 grow" title="bun run example">
    <TerminalScreen
      screen={screens.taskboard}
      label="The mudtasks example app: a list of task lists on the left, the tasks in the Inbox on the right, and key hints at the bottom."
    />
  </TerminalWindow>
</section>

<!-- Features -->
<section class="border-y border-base-300 bg-base-200">
  <div class="site-container py-24">
    <h2 class="text-3xl font-semibold tracking-tight">What you get</h2>
    <ul class="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
      {#each features as feature (feature.title)}
        <li class="card border border-base-300 bg-base-100">
          <div class="card-body">
            <h3 class="card-title text-xl">{feature.title}</h3>
            <p class="text-base-content/70">{feature.text}</p>
            {#if feature.href}
              <a class="link font-medium link-primary" href={feature.href}
                >{feature.link}</a
              >
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  </div>
</section>

<!-- Example -->
<section class="site-container py-24">
  <h2 class="text-3xl font-semibold tracking-tight">
    A counter in a few lines
  </h2>
  <p class="mt-4 max-w-prose text-base-content/70">
    Lay out with <code class="font-mono text-base-content">&lt;box&gt;</code>,
    write text with
    <code class="font-mono text-base-content">&lt;txt&gt;</code>, or use the
    ready-made components. Then call
    <code class="font-mono text-base-content">render()</code> to start the app.
  </p>
  <div class="mt-12 grid items-start gap-6 lg:grid-cols-2">
    <div class="grid gap-6">
      <CodeWindow title="Counter.svelte" html={data.counter} />
      <CodeWindow title="main.ts" html={data.main} />
    </div>
    <figure>
      <TerminalWindow title="bun main.ts">
        <TerminalScreen
          screen={screens.counter}
          label="A panel titled Counter showing Count: 3, an Increment button and the hint q to quit."
        />
      </TerminalWindow>
      <figcaption class="mt-4 text-sm text-base-content/70">
        The real output after pressing Enter three times. The button has focus,
        so the panel border is highlighted.
      </figcaption>
    </figure>
  </div>
</section>
