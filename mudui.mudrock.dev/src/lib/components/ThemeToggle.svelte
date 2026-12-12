<!-- Switches between the light and dark theme, like the toggle on mudrock.dev. -->
<script lang="ts">
  import { onMount } from "svelte";
  import { theme } from "#lib/theme.svelte.ts";

  // The page is prerendered without knowing the visitor's theme, so the icon
  // is picked in CSS (`dark:`) and the pressed state is set once mounted.
  let mounted = $state(false);
  onMount(() => (mounted = true));
</script>

<button
  type="button"
  class="btn btn-square btn-ghost btn-sm"
  aria-label="Dark theme"
  title="Dark theme"
  aria-pressed={mounted ? theme.dark : undefined}
  onclick={theme.toggle}
>
  <!-- Lucide's moon and sun icons -->
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class="size-4 text-primary dark:hidden"
  >
    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
  </svg>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class="hidden size-4 text-primary dark:block"
  >
    <circle cx="12" cy="12" r="4" />
    <path
      d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
    />
  </svg>
</button>
