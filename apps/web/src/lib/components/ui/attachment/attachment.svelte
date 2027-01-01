<script lang="ts">
  import type { HTMLAttributes } from "svelte/elements";

  import { type WithElementRef, cn } from "$lib/utils.js";

  import {
    type AttachmentOrientation,
    type AttachmentSize,
    type AttachmentState,
    attachmentVariants,
  } from "./variants";

  let {
    ref = $bindable(null),
    class: className,
    state = "done",
    size = "default",
    orientation = "horizontal",
    children,
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLDivElement>> & {
    state?: AttachmentState;
    size?: AttachmentSize;
    orientation?: AttachmentOrientation;
  } = $props();
</script>

<div
  bind:this={ref}
  data-slot="attachment"
  data-state={state}
  data-size={size}
  data-orientation={orientation}
  class={cn(attachmentVariants({ size, orientation }), className)}
  {...restProps}
>
  {@render children?.()}
</div>
