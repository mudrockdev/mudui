<script lang="ts">
  import "./layout.css";
  import favicon from "#lib/assets/favicon.svg";
  // Start downloading the main font with the page, not after the CSS.
  import interLatin from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";
  import GithubIcon from "#lib/components/GithubIcon.svelte";
  import ThemeToggle from "#lib/components/ThemeToggle.svelte";
  import { links } from "#lib/links.ts";
  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <link rel="icon" href={favicon} />
  <link
    rel="preload"
    href={interLatin}
    as="font"
    type="font/woff2"
    crossorigin="anonymous"
  />
</svelte:head>

<a
  href="#main"
  class="btn sr-only btn-primary focus:not-sr-only focus:fixed focus:inset-s-4 focus:top-4 focus:z-50"
>
  Skip to content
</a>

<div class="flex min-h-dvh flex-col bg-base-100 font-sans text-base-content">
  <header
    class="sticky top-0 z-40 border-b border-base-300 bg-base-100/95 backdrop-blur-sm supports-backdrop-filter:bg-base-100/85"
  >
    <div class="site-container flex h-16 items-center justify-between gap-6">
      <a href="/" class="font-mono text-lg font-bold tracking-tight">
        <span class="text-primary" aria-hidden="true">❯</span> mudui
      </a>
      <nav aria-label="Main">
        <ul class="flex items-center gap-1">
          <li>
            <a class="btn font-medium btn-ghost btn-sm" href="/components"
              >Components</a
            >
          </li>
          <li>
            <a class="btn font-medium btn-ghost btn-sm" href="/gallery"
              >Gallery</a
            >
          </li>
          <li>
            <a
              class="btn font-medium btn-ghost btn-sm"
              href={links.api}
              data-sveltekit-reload
            >
              API
            </a>
          </li>
          <li>
            <a
              class="btn btn-square btn-ghost btn-sm"
              href={links.github}
              rel="external"
              aria-label="mudui on GitHub"
            >
              <GithubIcon />
            </a>
          </li>
          <li><ThemeToggle /></li>
        </ul>
      </nav>
    </div>
  </header>

  <main id="main" tabindex="-1" class="grow focus:outline-none">
    {@render children()}
  </main>

  <footer class="border-t border-base-300">
    <div
      class="site-container flex flex-wrap items-center justify-between gap-4 py-8 text-sm text-base-content/70"
    >
      <p>mudui is open source under the MIT licence.</p>
      <ul class="flex flex-wrap gap-6">
        <li>
          <a class="hover:text-base-content" href="/components">Components</a>
        </li>
        <li><a class="hover:text-base-content" href="/gallery">Gallery</a></li>
        <li>
          <a
            class="hover:text-base-content"
            href={links.api}
            data-sveltekit-reload
          >
            API reference
          </a>
        </li>
        <li>
          <a class="hover:text-base-content" href={links.github} rel="external"
            >GitHub</a
          >
        </li>
        <li>
          <a class="hover:text-base-content" href={links.npm} rel="external"
            >npm</a
          >
        </li>
        <li>
          <a class="hover:text-base-content" href={links.mudrock} rel="external"
            >mudrock.dev</a
          >
        </li>
      </ul>
    </div>
  </footer>
</div>
