<script lang="ts">
  import { Moon, Sun } from "@lucide/svelte";

  import { Button } from "$lib/components/ui/button";

  let {
    title,
    dark,
    onToggleTheme,
    onLogout,
  }: { title: string; dark: boolean; onToggleTheme: () => void; onLogout?: () => void } = $props();
  const isOverview = $derived(title === "Обзор");
  const themeLabel = $derived(dark ? "Включить светлую тему" : "Включить тёмную тему");
</script>

<header class={isOverview ? "panel-topbar" : "panel-topbar inner-topbar"}>
  <div class={isOverview ? "brand-crumbs" : "brand-crumbs inner-page"}>
    <a class="brand-name" href="#overview">Новости кафедры</a>
  </div>
  <div class="topbar-actions">
    <Button
      variant="ghost"
      size="icon"
      class="theme-toggle"
      aria-label={themeLabel}
      title={themeLabel}
      onclick={onToggleTheme}
    >
      {#if dark}<Sun size={16} />{:else}<Moon size={16} />{/if}
    </Button>
    {#if isOverview}<Button variant="outline" href="#settings">Настройки Telegram</Button>{/if}
    {#if onLogout}<Button variant="ghost" onclick={onLogout}>Выйти</Button>{/if}
  </div>
</header>
