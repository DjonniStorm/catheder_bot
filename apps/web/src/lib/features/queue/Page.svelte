<script lang="ts">
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";

  import type { QueueJob } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import HelpButton from "$lib/components/ui/HelpButton.svelte";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as Dialog from "$lib/components/ui/dialog";
  import { Input } from "$lib/components/ui/input";
  import * as Table from "$lib/components/ui/table";

  import { Resource } from "../resource.svelte";
  import PublicationRow from "./PublicationRow.svelte";
  import SendToChat from "./SendToChat.svelte";
  import {
    type QueueFilters,
    QueueTable,
    canRetryDelivery,
    deliveryLabels,
    groupPublications,
    isHistory,
    publicationId,
  } from "./queue-table";

  interface Target {
    id: number;
    chatId: string | null;
  }
  type Confirmation = { kind: "retry"; targets: Target[] } | { kind: "cancel"; id: number };

  const queue = new Resource<QueueJob[]>();
  const queueTable = new QueueTable();
  let filters = $state<QueueFilters>({ title: "", recipient: "", status: "", kind: "" });
  let history = $state(new URLSearchParams(location.hash.split("?")[1]).get("tab") === "history");
  let page = $state(0);
  let busy = $state(false);
  let feedback = $state("");
  let helpOpen = $state(false);
  let confirmation = $state<Confirmation | null>(null);
  let sendNews = $state<QueueJob | null>(null);
  const selected = new SvelteSet<number>();
  const snapshot = $derived(queue.data ?? []);
  const publications = $derived(
    history
      ? groupPublications(snapshot.filter(isHistory))
      : groupPublications(snapshot).filter(({ jobs }) => jobs.some((job) => !isHistory(job))),
  );
  const view = $derived(queueTable.view(publications, filters, page));
  const selectedJobs = $derived(
    snapshot.filter(
      (job) =>
        selected.has(publicationId(job)) && isHistory(job) === history && canRetryDelivery(job),
    ),
  );
  const load = () => queue.load(() => panelApi.queue());

  onMount(() => {
    void load();
    const timer = setInterval(() => {
      if (!busy) {
        void load();
      }
    }, 5000);
    return () => {
      clearInterval(timer);
      queue.dispose();
    };
  });

  const setHistory = (next: boolean): void => {
    history = next;
    page = 0;
    selected.clear();
    filters.status = "";
    const params = new URLSearchParams(location.hash.split("?")[1]);
    if (next) {
      params.set("tab", "history");
    } else {
      params.delete("tab");
    }
    const query = params.toString();
    window.history.replaceState(null, "", "#queue" + (query === "" ? "" : "?" + query));
  };

  const run = async (action: () => Promise<string>): Promise<void> => {
    if (busy) {
      return;
    }
    busy = true;
    feedback = "";
    try {
      feedback = await action();
      selected.clear();
      await load();
    } catch {
      feedback = "Не удалось изменить очередь. Обновите список перед повтором.";
    } finally {
      busy = false;
    }
  };

  const retry = (targets: Target[], confirmDuplicate = false): void => {
    void run(async () => {
      let retried = 0;
      for (let offset = 0; offset < targets.length; offset += 100) {
        const batch = await panelApi.retryQueue({
          targets: targets.slice(offset, offset + 100),
          confirmDuplicate,
        }).promise;
        retried += batch.retried;
      }
      return `Возвращено в очередь: ${retried}`;
    });
  };

  const requestRetry = (jobs: QueueJob[]): void => {
    const targets = jobs.map(({ id, chatId }) => ({ id, chatId }));
    if (targets.length === 0) {
      return;
    }
    if (jobs.some(({ state }) => state === "uncertain" || state === "sent")) {
      confirmation = { kind: "retry", targets };
    } else {
      retry(targets);
    }
  };

  const confirm = (): void => {
    const action = confirmation;
    confirmation = null;
    if (action?.kind === "retry") {
      retry(action.targets, true);
    } else if (action?.kind === "cancel") {
      void run(async () => {
        const { cancelled } = await panelApi.cancelPublication(action.id).promise;
        return `Отменено отправок: ${cancelled}`;
      });
    }
  };

  const resetPage = (): void => {
    page = 0;
    selected.clear();
  };
</script>

<PageHeading title="Очередь публикаций" description="Статус доставки по публикациям и чатам.">
  {#snippet actions()}
    <Button href="#announcement">Новое объявление</Button>
  {/snippet}
  {#snippet help()}
    <HelpButton
      label="Как работает очередь"
      onclick={() => {
        helpOpen = true;
      }}
    />
  {/snippet}
</PageHeading>

<Card.Root class="queue-surface queue-page-surface">
  <Card.Content class="grid gap-3">
    <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Раздел очереди">
      <Button
        variant={history ? "ghost" : "secondary"}
        aria-pressed={!history}
        onclick={() => setHistory(false)}
      >
        В работе
      </Button>
      <Button
        variant={history ? "secondary" : "ghost"}
        aria-pressed={history}
        onclick={() => setHistory(true)}
      >
        История
      </Button>
    </div>
    <div class="flex flex-wrap items-end gap-3" role="group" aria-label="Фильтры очереди">
      <label class="grid gap-1 text-sm">
        Публикация<Input type="search" bind:value={filters.title} oninput={resetPage} />
      </label>
      <label class="grid gap-1 text-sm">
        Чат<Input type="search" bind:value={filters.recipient} oninput={resetPage} />
      </label>
      <label class="grid gap-1 text-sm">
        Тип публикации
        <select
          class="h-8 rounded-md border bg-background px-2"
          bind:value={filters.kind}
          onchange={resetPage}
        >
          <option value="">Все типы</option><option value="news">Новости</option><option
            value="announcement"
          >
            Объявления
          </option>
        </select>
      </label>
      <label class="grid gap-1 text-sm">
        Статус
        <select
          class="h-8 rounded-md border bg-background px-2"
          bind:value={filters.status}
          onchange={resetPage}
        >
          <option value="">Все статусы</option>
          {#each Object.entries(deliveryLabels) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>
      <Button
        variant="outline"
        disabled={busy || selectedJobs.length === 0 || selectedJobs.length > 100}
        onclick={() => requestRetry(selectedJobs)}
      >
        Повторить выбранные ({selectedJobs.length})
      </Button>
      {#if !history}
        <Button
          variant="outline"
          disabled={busy || !snapshot.some(({ state }) => state === "failed")}
          onclick={() => {
            void run(async () => {
              const { retried } = await panelApi.retryQueue({ allFailed: true }).promise;
              return `Возвращено в очередь: ${retried}`;
            });
          }}
        >
          Повторить все ошибки
        </Button>
      {/if}
    </div>
    {#if selectedJobs.length > 100}<p class="text-sm text-muted-foreground">
        Выберите до 100 доставок за один повтор.
      </p>{/if}
    {#if feedback}<p class="action-message" role="status">{feedback}</p>{/if}
    {#if queue.data === null}
      <LoadState
        loading={queue.loading}
        error={queue.error}
        onRetry={() => {
          void load();
        }}
      />
    {:else}
      {#if queue.error}<p class="stale-note" role="status">
          Не удалось обновить очередь. Показаны последние данные.
        </p>{/if}
      <div class="queue-table-wrap">
        <Table.Root>
          <Table.Header>
            <Table.Row>
              <Table.Head>Публикация</Table.Head>
              <Table.Head>Чаты</Table.Head>
              <Table.Head>Доставка</Table.Head>
              <Table.Head class="text-right">Действия</Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {#each view.publications as publication (publication.id)}
              <PublicationRow
                {publication}
                {busy}
                onRetry={requestRetry}
                onCancel={(id) => {
                  confirmation = { kind: "cancel", id };
                }}
                onSend={(job) => {
                  sendNews = job;
                }}
                checked={selected.has(publication.id)}
                onToggle={() => {
                  if (selected.has(publication.id)) {
                    selected.delete(publication.id);
                  } else {
                    selected.add(publication.id);
                  }
                }}
              />
            {:else}
              <Table.Row>
                <Table.Cell colspan={4} class="py-8 text-center text-muted-foreground">
                  {history
                    ? "В истории нет публикаций по выбранным фильтрам."
                    : "Нет ожидающих или проблемных публикаций по выбранным фильтрам."}
                </Table.Cell>
              </Table.Row>
            {/each}
          </Table.Body>
        </Table.Root>
      </div>
      {#if view.pageCount > 1}
        <nav class="flex items-center justify-between gap-2" aria-label="Страницы очереди">
          <span class="text-sm text-muted-foreground">
            {view.first}–{view.last} из {view.count}
          </span>
          <div class="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={view.page === 0}
              onclick={() => {
                page = view.page - 1;
              }}
            >
              Назад
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={view.page + 1 >= view.pageCount}
              onclick={() => {
                page = view.page + 1;
              }}
            >
              Далее
            </Button>
          </div>
        </nav>
      {/if}
    {/if}
  </Card.Content>
</Card.Root>

{#if sendNews}
  <SendToChat
    news={sendNews}
    onClose={() => {
      sendNews = null;
    }}
    onQueued={(chat) => {
      feedback = `Поставлено в очередь для чата «${chat}».`;
      void load();
    }}
  />
{/if}

<Dialog.Root bind:open={helpOpen}>
  <Dialog.Content>
    <Dialog.Header>
      <Dialog.Title>Как работает очередь</Dialog.Title>
      <Dialog.Description>
        Раскройте публикацию, затем чат. Там видны статус сообщения и действие «Повторить».
      </Dialog.Description>
    </Dialog.Header>
    <p class="text-sm">
      «Отменить оставшиеся» снимает ожидающие отправки. Доставленные сообщения остаются в Telegram.
    </p>
  </Dialog.Content>
</Dialog.Root>

<Dialog.Root
  open={confirmation !== null}
  onOpenChange={(open) => {
    if (!open) {
      confirmation = null;
    }
  }}
>
  <Dialog.Content>
    <Dialog.Header>
      <Dialog.Title>
        {confirmation?.kind === "cancel" ? "Отменить оставшиеся отправки?" : "Повторить отправку?"}
      </Dialog.Title>
      <Dialog.Description>
        {confirmation?.kind === "cancel"
          ? "Ожидающие задачи будут отменены. Уже отправленные сообщения и отправки в процессе останутся."
          : "Telegram мог уже доставить сообщение. При повторе возможен дубликат."}
      </Dialog.Description>
    </Dialog.Header>
    <Dialog.Footer>
      <Button
        variant="outline"
        onclick={() => {
          confirmation = null;
        }}
      >
        Назад
      </Button>
      <Button
        variant={confirmation?.kind === "cancel" ? "destructive" : "default"}
        onclick={confirm}
      >
        Подтвердить
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
