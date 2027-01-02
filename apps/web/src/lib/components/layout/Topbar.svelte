<script lang="ts">
  import { Moon, Sun } from "@lucide/svelte";

  import type { PanelBot } from "@catheder/shared";

  import { Button } from "$lib/components/ui/button";
  import * as Select from "$lib/components/ui/select";

  let {
    title,
    dark,
    onToggleTheme,
    onLogout,
    bots,
    botId,
    onSelectBot,
  }: {
    title: string;
    dark: boolean;
    onToggleTheme: () => void;
    onLogout?: () => void;
    bots?: PanelBot[];
    botId: string;
    onSelectBot: (id: string) => void;
  } = $props();
  const isOverview = $derived(title === "Обзор");
  const themeLabel = $derived(dark ? "Включить светлую тему" : "Включить тёмную тему");
  const botName = $derived(bots?.find((bot) => bot.id === botId)?.name);
  const visibleBots = $derived((bots ?? []).filter((bot) => !bot.hidden || bot.id === botId));
</script>

<header class={isOverview ? "panel-topbar" : "panel-topbar inner-topbar"}>
  <div class={isOverview ? "brand-crumbs" : "brand-crumbs inner-page"}>
    <a class="brand-name" href="#overview">Новости кафедры</a>
  </div>
  <div class="topbar-actions">
    {#if botName}
      <Select.Root
        type="single"
        value={botId}
        onValueChange={(id) => {
          if (id) {
            onSelectBot(id);
          }
        }}
      >
        <Select.Trigger
          class="w-24 min-w-0 sm:w-36"
          aria-label={`Выбранный бот: ${botName}`}
          title={botName}
        >
          <span class="truncate">{botName}</span>
        </Select.Trigger>
        <Select.Content align="end">
          <Select.Group>
            {#each visibleBots as bot (bot.id)}
              <Select.Item value={bot.id} label={bot.name}>
                {bot.name}{bot.active ? "" : " · отключён"}
              </Select.Item>
            {/each}
          </Select.Group>
        </Select.Content>
      </Select.Root>
    {/if}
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
