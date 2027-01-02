<script lang="ts">
  import type { TelegramChat } from "@catheder/shared";

  import { Button } from "$lib/components/ui/button";
  import { Checkbox } from "$lib/components/ui/checkbox";
  import * as Dialog from "$lib/components/ui/dialog";
  import { Input } from "$lib/components/ui/input";
  import { ScrollArea } from "$lib/components/ui/scroll-area";

  let {
    open = $bindable(false),
    chats,
    selected,
    onToggle,
    limit,
  }: {
    open?: boolean;
    chats: TelegramChat[];
    selected: string[];
    onToggle: (id: string) => void;
    limit: number;
  } = $props();

  let search = $state("");
  let page = $state(0);
  const size = 8;
  const name = (chat: TelegramChat): string => chat.title ?? chat.username ?? "Чат без названия";
  const filtered = $derived(
    chats.filter((chat) =>
      name(chat).toLocaleLowerCase("ru").includes(search.trim().toLocaleLowerCase("ru")),
    ),
  );
  const pageCount = $derived(Math.max(1, Math.ceil(filtered.length / size)));
  const current = $derived(Math.min(page, pageCount - 1));
  const results = $derived(filtered.slice(current * size, (current + 1) * size));
</script>

<Dialog.Root bind:open>
  <Dialog.Content class="sm:max-w-lg">
    <Dialog.Header>
      <Dialog.Title>Получатели</Dialog.Title>
      <Dialog.Description>
        Выберите группы и каналы по названию. Выбрано: {selected.length}.
      </Dialog.Description>
    </Dialog.Header>
    <Input
      type="search"
      aria-label="Поиск по названию чата"
      placeholder="Поиск по названию"
      bind:value={search}
      oninput={() => {
        page = 0;
      }}
    />
    <ScrollArea class="max-h-64 rounded-md border border-border">
      <ul class="divide-y divide-border">
        {#each results as chat (chat.id)}
          <li>
            <label class="flex cursor-pointer items-center gap-3 p-3">
              <Checkbox
                checked={selected.includes(chat.id)}
                disabled={selected.length >= limit && !selected.includes(chat.id)}
                onCheckedChange={() => onToggle(chat.id)}
              />
              <span class="min-w-0 flex-1 truncate">{name(chat)}</span>
              <span class="text-xs text-muted-foreground">
                {chat.type === "channel" ? "Канал" : "Группа"}
              </span>
            </label>
          </li>
        {:else}
          <li class="p-3 text-muted-foreground">Подходящих чатов нет.</li>
        {/each}
      </ul>
    </ScrollArea>
    <Dialog.Footer class="sm:justify-between">
      {#if pageCount > 1}
        <nav class="flex items-center gap-2" aria-label="Страницы получателей">
          <Button
            size="sm"
            variant="outline"
            disabled={current === 0}
            onclick={() => {
              page = current - 1;
            }}
          >
            Назад
          </Button>
          <span>{current + 1} из {pageCount}</span>
          <Button
            size="sm"
            variant="outline"
            disabled={current + 1 >= pageCount}
            onclick={() => {
              page = current + 1;
            }}
          >
            Далее
          </Button>
        </nav>
      {/if}
      <Button
        onclick={() => {
          open = false;
        }}
      >
        Готово
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
