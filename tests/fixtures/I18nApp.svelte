<script lang="ts">
  // The compiled Paraglide messages come in as props, so this file
  // type-checks before the test has compiled them.
  interface Messages {
    greeting(inputs: { name: string }): string;
    tasks(inputs: { count: number }): string;
  }

  let {
    messages,
    getLocale,
    count = 1,
  }: { messages: Messages; getLocale: () => string; count?: number } = $props();
</script>

<txt>{messages.greeting({ name: "Ada" })}</txt>
<txt>{messages.tasks({ count })}</txt>
<txt>number: {new Intl.NumberFormat(getLocale()).format(1234.5)}</txt>
