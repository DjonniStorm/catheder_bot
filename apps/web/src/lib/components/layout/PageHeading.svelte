<script lang="ts">
  import type { Snippet } from "svelte";

  import * as Breadcrumb from "$lib/components/ui/breadcrumb";

  let {
    title,
    description,
    parent,
    actions,
    help,
  }: {
    title: string;
    description: string;
    parent?: { label: string; href: string };
    actions?: Snippet;
    help?: Snippet;
  } = $props();
</script>

<div class="page-heading">
  <div>
    <Breadcrumb.Root class="page-breadcrumb">
      <Breadcrumb.List>
        <Breadcrumb.Item>
          <Breadcrumb.Link href="#overview">Главная</Breadcrumb.Link>
        </Breadcrumb.Item>
        <Breadcrumb.Separator>/</Breadcrumb.Separator>
        {#if parent}
          <Breadcrumb.Item>
            <Breadcrumb.Link href={parent.href}>{parent.label}</Breadcrumb.Link>
          </Breadcrumb.Item>
          <Breadcrumb.Separator>/</Breadcrumb.Separator>
        {/if}
        <Breadcrumb.Item><Breadcrumb.Page>{title}</Breadcrumb.Page></Breadcrumb.Item>
      </Breadcrumb.List>
    </Breadcrumb.Root>
    <div class="flex items-center gap-2">
      <p>{description}</p>
      {@render help?.()}
    </div>
  </div>
  {#if actions}<div class="heading-actions">{@render actions()}</div>{/if}
</div>
