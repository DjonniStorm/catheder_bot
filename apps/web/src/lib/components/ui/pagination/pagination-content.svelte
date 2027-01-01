<script lang="ts">
  import type { HTMLAttributes } from "svelte/elements";

  import { type WithElementRef, cn } from "$lib/utils.js";

  let {
    ref = $bindable(null),
    class: className,
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLUListElement>> = $props();
</script>

<ul
  bind:this={ref}
  data-slot="pagination-content"
  class={cn("gap-0.5 flex items-center", className)}
  {...restProps}
>
  {@render children?.()}
</ul>
