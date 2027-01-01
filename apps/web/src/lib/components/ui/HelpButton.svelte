<script lang="ts">
  import { CircleHelp } from "@lucide/svelte";

  import Tooltip from "$lib/components/ui/Tooltip.svelte";
  import { Button } from "$lib/components/ui/button";

  let { label, onclick }: { label: string; onclick: () => void } = $props();
</script>

<Tooltip text={label}>
  {#snippet children(tooltipId)}
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-describedby={tooltipId}
      aria-haspopup="dialog"
      {onclick}
    >
      <CircleHelp data-icon="inline-start" />
    </Button>
  {/snippet}
</Tooltip>
