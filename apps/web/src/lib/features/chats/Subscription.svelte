<script lang="ts">
  import { untrack } from "svelte";
  import { z } from "zod";

  import type { NewsSourceSummary, TelegramChat } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import { Button } from "$lib/components/ui/button";
  import * as Dialog from "$lib/components/ui/dialog";
  import { Input } from "$lib/components/ui/input";
  import * as RadioGroup from "$lib/components/ui/radio-group";
  import * as Select from "$lib/components/ui/select";
  import { Switch } from "$lib/components/ui/switch";

  let {
    chat,
    sources,
    onClose,
    onSave,
  }: {
    chat: TelegramChat;
    sources: NewsSourceSummary[];
    onClose: () => void;
    onSave: () => Promise<void>;
  } = $props();

  const initial = untrack(() => chat);
  let enabled = $state(initial.enabled);
  let include = $state(initial.filters.includeKeywords.join(", "));
  let exclude = $state(initial.filters.excludeKeywords.join(", "));
  let source = $state(initial.filters.sources[0] ?? "");
  let scope = $state<"bot" | "global">(initial.block === "global" ? "global" : "bot");
  let confirm = $state(false);
  let busy = $state(false);
  let error = $state("");

  const keywords = z
    .string()
    .transform((value) =>
      value
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().max(100)).max(20));

  const save = async (): Promise<void> => {
    const parsed = z
      .object({ include: keywords, exclude: keywords })
      .safeParse({ include, exclude });
    if (!parsed.success) {
      error = "Укажите до 20 слов в каждом поле, максимум 100 символов на слово.";
      return;
    }
    busy = true;
    error = "";
    try {
      await panelApi.subscription(chat.id, enabled, {
        ...chat.filters,
        includeKeywords: parsed.data.include,
        excludeKeywords: parsed.data.exclude,
        sources: source === "" ? [] : [source],
      }).promise;
      await onSave();
      onClose();
    } catch {
      error = "Не удалось сохранить подписку.";
    } finally {
      busy = false;
    }
  };

  const changeBlock = async (): Promise<void> => {
    const blocked = chat.block === null;
    busy = true;
    error = "";
    try {
      await panelApi.chatBlock(chat.id, scope, blocked).promise;
      await onSave();
      onClose();
    } catch {
      error = "Не удалось изменить блокировку.";
    } finally {
      busy = false;
    }
  };
</script>

<Dialog.Root
  open={true}
  onOpenChange={(open) => {
    if (!open && !busy) {
      onClose();
    }
  }}
>
  <Dialog.Content class="max-h-[90vh] overflow-y-auto sm:max-w-lg">
    <Dialog.Header>
      <Dialog.Title>
        Подписка чата · {chat.title ?? chat.username ?? "Чат без названия"}
      </Dialog.Title>
      <Dialog.Description>Выберите, какие новости отправлять в этот чат.</Dialog.Description>
    </Dialog.Header>
    <form
      class="form-stack"
      onsubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div class="flex items-center justify-between gap-3">
        <label for="chat-publishing">Автоматическая рассылка</label>
        <Switch id="chat-publishing" bind:checked={enabled} disabled={busy} />
      </div>
      {#if chat.type !== "private"}
        <label>
          Хотя бы одно из слов<Input bind:value={include} placeholder="Через запятую" />
        </label>
        <label>
          Пропускать новости с этими словами<Input
            bind:value={exclude}
            placeholder="Через запятую"
          />
        </label>
        <div class="grid gap-2">
          <label for="chat-source">Источники</label>
          <Select.Root
            type="single"
            value={source || "all"}
            onValueChange={(value) => {
              source = value === "all" ? "" : value;
            }}
          >
            <Select.Trigger id="chat-source" class="w-full">
              {source === ""
                ? "Все источники"
                : (sources.find(({ id }) => id === source)?.name ?? "Сохранённый фильтр")}
            </Select.Trigger>
            <Select.Content>
              <Select.Item value="all">Все источники</Select.Item>
              {#each sources as item (item.id)}
                <Select.Item value={item.id}>{item.name}</Select.Item>
              {/each}
              {#if source && !sources.some(({ id }) => id === source)}
                <Select.Item value={source}>Сохранённый фильтр</Select.Item>
              {/if}
            </Select.Content>
          </Select.Root>
        </div>
      {/if}
      <Dialog.Footer>
        <Button type="submit" disabled={busy}>Сохранить</Button>
      </Dialog.Footer>
    </form>
    <section class="grid gap-3 border-t border-border pt-4">
      <h3 class="font-semibold">
        {chat.block === null ? "Заблокировать чат" : "Чат заблокирован"}
      </h3>
      <p class="text-sm text-muted-foreground">
        Блокировка останавливает автоматическую и ручную отправку.
      </p>
      {#if chat.block === null}
        <RadioGroup.Root
          value={scope}
          onValueChange={(value) => {
            scope = value === "global" ? "global" : "bot";
          }}
          aria-label="Область блокировки"
        >
          <label class="flex items-center gap-2">
            <RadioGroup.Item value="bot" /> Только у выбранного бота
          </label>
          <label class="flex items-center gap-2">
            <RadioGroup.Item value="global" /> Сразу у всех ботов
          </label>
        </RadioGroup.Root>
      {:else}
        <p class="text-sm">{chat.block === "global" ? "У всех ботов" : "У выбранного бота"}</p>
      {/if}
      {#if confirm}
        <div class="flex flex-wrap gap-2">
          <Button
            variant="destructive"
            disabled={busy}
            onclick={() => {
              void changeBlock();
            }}
          >
            {chat.block === null ? "Подтвердить блокировку" : "Подтвердить разблокировку"}
          </Button>
          <Button
            variant="outline"
            onclick={() => {
              confirm = false;
            }}
          >
            Отмена
          </Button>
        </div>
      {:else}
        <div>
          <Button
            variant="outline"
            disabled={busy}
            onclick={() => {
              confirm = true;
            }}
          >
            {chat.block === null ? "Заблокировать" : "Разблокировать"}
          </Button>
        </div>
      {/if}
    </section>
    {#if error}<p class="error-copy" role="alert">{error}</p>{/if}
  </Dialog.Content>
</Dialog.Root>
