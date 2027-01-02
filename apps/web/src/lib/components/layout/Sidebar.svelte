<script lang="ts">
  import {
    Bot,
    ClipboardList,
    LayoutDashboard,
    MessageSquare,
    Radio,
    Settings,
    Users,
  } from "@lucide/svelte";

  import HelpButton from "$lib/components/ui/HelpButton.svelte";
  import { type Page, pages } from "$lib/navigation";

  let { page, onHelp }: { page: Page; onHelp: () => void } = $props();
  const icons = {
    overview: LayoutDashboard,
    queue: ClipboardList,
    chats: MessageSquare,
    users: Users,
    events: Radio,
    settings: Settings,
    bots: Bot,
    sources: Radio,
    news: ClipboardList,
    admins: Users,
    announcement: ClipboardList,
  };
  const items = pages
    .filter(({ id }) => id !== "announcement")
    .map((item) => ({ ...item, icon: icons[item.id] }));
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
    <HelpButton label="Как подключить чат" onclick={onHelp} />
  </div>
</aside>
