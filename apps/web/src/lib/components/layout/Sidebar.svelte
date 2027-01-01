<script lang="ts">
  import {
    Bot,
    CircleHelp,
    ClipboardList,
    LayoutDashboard,
    MessageSquare,
    Radio,
    Settings,
    Users,
  } from "@lucide/svelte";

  import Tooltip from "$lib/components/ui/Tooltip.svelte";
  import { Button } from "$lib/components/ui/button";
  import { type Page, pages } from "$lib/navigation";

  let { page, onHelp }: { page: Page; onHelp: () => void } = $props();
  const icons = {
    overview: LayoutDashboard,
    queue: ClipboardList,
    chats: MessageSquare,
    users: Users,
    events: Radio,
    settings: Settings,
  };
  const items = pages.map((item) => ({ ...item, icon: icons[item.id] }));
</script>

<aside class="panel-sidebar">
  <div class="panel-brand">
    <span class="brand-symbol"><Bot size={20} /></span>
    <div><strong>Новости кафедры</strong><small>Панель управления</small></div>
  </div>
  <div class="sidebar-caption">Рабочее пространство</div>
  <nav aria-label="Разделы панели">
    {#each items as item (item.id)}
      <a
        href={"#" + item.id}
        class={page === item.id ? "chosen" : ""}
        aria-current={page === item.id ? "page" : undefined}
      >
        <item.icon size={18} />{item.label}
      </a>
    {/each}
  </nav>
  <div class="sidebar-footer">
    <Tooltip text="Инструкция по подключению бота">
      {#snippet children(tooltipId)}
        <Button variant="ghost" aria-describedby={tooltipId} onclick={onHelp}>
          <CircleHelp size={17} />Как это работает?
        </Button>
      {/snippet}
    </Tooltip>
  </div>
</aside>
