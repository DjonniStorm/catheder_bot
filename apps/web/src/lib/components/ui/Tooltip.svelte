<script lang="ts">
  import type { Snippet } from "svelte";

  let { text, children }: { text: string; children: Snippet<[string]> } = $props();
  const id = $props.id();
</script>

<span class="group relative inline-flex">
  {@render children(id)}
  <span
    {id}
    role="tooltip"
    class="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs text-background group-hover:block group-focus-within:block"
  >
    {text}
  </span>
</span>
