<script lang="ts">
  import type { Snippet } from "svelte";

  import * as Breadcrumb from "$lib/components/ui/breadcrumb";

  let { title, description, actions }: { title: string; description: string; actions?: Snippet } =
    $props();
</script>

<div class="page-heading">
  <div>
    <Breadcrumb.Root class="page-breadcrumb">
      <Breadcrumb.List>
        <Breadcrumb.Item>
          <Breadcrumb.Link href="#overview">Главная</Breadcrumb.Link>
        </Breadcrumb.Item>
        <Breadcrumb.Separator>/</Breadcrumb.Separator>
        <Breadcrumb.Item><Breadcrumb.Page>{title}</Breadcrumb.Page></Breadcrumb.Item>
      </Breadcrumb.List>
    </Breadcrumb.Root>
    <p>{description}</p>
  </div>
  {#if actions}<div class="heading-actions">{@render actions()}</div>{/if}
</div>
