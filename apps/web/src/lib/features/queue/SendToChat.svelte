<script lang="ts">
  import { ChevronLeft, ChevronRight } from "@lucide/svelte";
  import { onMount } from "svelte";
  import { match } from "ts-pattern";

  import { type QueueJob, type TelegramChat, isPublicationTarget } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import { HttpError, type Task } from "$lib/api/requests";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import { Button } from "$lib/components/ui/button";
  import { Input } from "$lib/components/ui/input";

  import { Resource } from "../resource.svelte";

  let {
    news,
    onClose,
    onQueued,
    enqueue = (id, chatId) => panelApi.sendToChat(id, chatId),
  }: {
    news: Pick<QueueJob, "id" | "title">;
    onClose: () => void;
    onQueued: (name: string) => void;
    enqueue?: (id: number, chatId: string) => Task<{ queued: boolean }>;
  } = $props();
  const chats = new Resource<TelegramChat[]>();
  const pageSize = 10;
  let dialog: HTMLDialogElement;
  let search = $state("");
  let page = $state(0);
  let selected = $state<TelegramChat | null>(null);
  let submitting = $state(false);
  let error = $state("");

  const chatName = (chat: TelegramChat) => chat.title ?? chat.username ?? "Чат без названия";
  const eligible = $derived((chats.data ?? []).filter(isPublicationTarget));
  const filtered = $derived(
    eligible.filter((chat) =>
      chatName(chat).toLocaleLowerCase("ru-RU").includes(search.trim().toLocaleLowerCase("ru-RU")),
    ),
  );
  const pageCount = $derived(Math.ceil(filtered.length / pageSize));
  const start = $derived(page * pageSize);
  const visible = $derived(filtered.slice(start, start + pageSize));

  const load = () => {
    void chats.load(() => panelApi.chats());
  };

  onMount(() => {
    dialog.showModal();
    load();
    return () => chats.dispose();
  });

  const submit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const target = selected;
    if (target === null || submitting) {
      return;
    }
    submitting = true;
    error = "";
    try {
      await enqueue(news.id, target.id).promise;
      onQueued(chatName(target));
      dialog.close();
    } catch (failure) {
      error = match(failure instanceof HttpError ? failure.status : null)
        .with(
          409,
          () =>
            "Для этой новости уже есть строка выбранного чата. Используй «Повторить» в этой строке.",
        )
        .with(422, () => "Бот сейчас не может писать в этот чат. Проверь права в Telegram.")
        .with(404, () => "Новость больше не найдена в очереди.")
        .otherwise(() => "Не удалось поставить новость в очередь. Попробуй ещё раз.");
    } finally {
      submitting = false;
    }
  };
</script>

<dialog
  bind:this={dialog}
  class="queue-confirm w-[540px] max-h-[calc(100dvh-2rem)] overflow-y-auto"
  aria-labelledby="queue-send-title"
  onclose={onClose}
  oncancel={(event) => {
    if (submitting) {
      event.preventDefault();
    }
  }}
>
  <h2 id="queue-send-title">Отправить в чат</h2>
  <p class="text-sm text-muted-foreground">Новость · {news.title}</p>
  <form class="mt-4" onsubmit={submit}>
    <label class="grid gap-2 text-sm">
      Найти чат
      <Input
        type="search"
        placeholder="Название группы или канала"
        bind:value={search}
        disabled={submitting}
        oninput={() => {
          page = 0;
          selected = null;
          error = "";
        }}
      />
    </label>

    {#if chats.loading || chats.error}
      <LoadState loading={chats.loading} error={chats.error} onRetry={load} />
    {:else if eligible.length === 0}
      <p class="mt-3 text-sm text-muted-foreground">
        Нет подключённых групп или каналов, в которых бот может писать.
      </p>
    {:else if filtered.length === 0}
      <p class="mt-3 text-sm text-muted-foreground">По этому названию чатов не найдено.</p>
    {:else}
      {#key page}
        <fieldset
          class="mt-3 max-h-[min(11rem,32dvh)] divide-y overflow-y-auto rounded-md border"
          aria-label="Подключённые чаты"
        >
          {#each visible as chat (chat.id)}
            <label
              class="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-muted"
            >
              <input
                type="radio"
                name="destination"
                class="accent-primary"
                checked={selected?.id === chat.id}
                disabled={submitting}
                onchange={() => {
                  selected = chat;
                  error = "";
                }}
              />
              <span class="min-w-0 flex-1 break-words">{chatName(chat)}</span>
              <span class="text-muted-foreground">
                {chat.type === "channel" ? "Канал" : "Группа"}
              </span>
            </label>
          {/each}
        </fieldset>
      {/key}
      <div
        class="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"
      >
        <span>
          Чаты {start + 1}–{Math.min(start + pageSize, filtered.length)} из {filtered.length}
        </span>
        <div class="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Предыдущая страница"
            disabled={page === 0 || submitting}
            onclick={() => {
              page -= 1;
            }}
          >
            <ChevronLeft size={16} />
          </Button>
          <span>{page + 1} из {pageCount}</span>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Следующая страница"
            disabled={page + 1 >= pageCount || submitting}
            onclick={() => {
              page += 1;
            }}
          >
            <ChevronRight size={16} />
          </Button>
        </div>
      </div>
    {/if}
    <p class="mt-3 text-sm text-muted-foreground">
      {selected === null
        ? "Доставка появится в очереди для выбранного чата."
        : `Получатель · ${chatName(selected)}`}
    </p>
    {#if error}<p class="error-copy mt-2" role="alert">{error}</p>{/if}
    <div class="queue-actions">
      <Button type="button" variant="outline" disabled={submitting} onclick={() => dialog.close()}>
        Отмена
      </Button>
      <Button type="submit" disabled={selected === null || submitting}>
        {submitting ? "Добавляю…" : "Поставить в очередь"}
      </Button>
    </div>
  </form>
</dialog>
