<script lang="ts">
  import { Ellipsis } from "@lucide/svelte";
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";

  import type { PollState, QueueJob } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import HelpButton from "$lib/components/ui/HelpButton.svelte";
  import { Badge } from "$lib/components/ui/badge";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
  import { Input } from "$lib/components/ui/input";
  import { formatPollTime } from "$lib/poll-time";

  import { Resource } from "../resource.svelte";
  import SendToChat from "./SendToChat.svelte";
  import { type QueueFilters, QueueTable, queueRecipient } from "./queue-table";

  const queue = new Resource<QueueJob[]>();
  const poll = new Resource<PollState>();
  const queueTable = new QueueTable();
  let filters = $state<QueueFilters>({ title: "", recipient: "", status: "" });
  let page = $state(0);
  let checking = $state(false);
  let queueHelp = $state<HTMLDialogElement>();
  let message = $state("");
  let selected = $state(new SvelteSet<string>());
  let retrying = $state(false);
  let confirmation = $state<{ targets: { id: number; chatId: string | null }[] } | null>(null);
  let retryDialog = $state<HTMLDialogElement>();
  let sendNews = $state<QueueJob | null>(null);

  const jobKey = (job: Pick<QueueJob, "id" | "chatId">) => JSON.stringify([job.id, job.chatId]);
  const canRetry = (job: QueueJob) => job.state !== "sending";
  const retryable = $derived((queue.data ?? []).filter(canRetry));
  const view = $derived(queueTable.view(queue.data ?? [], filters, page));
  const pageRetryable = $derived(view.jobs.filter(canRetry));
  const pageSelected = $derived(
    pageRetryable.length > 0 && pageRetryable.every((job) => selected.has(jobKey(job))),
  );
  const selectedJobs = $derived(retryable.filter((job) => selected.has(jobKey(job))));
  const hasFailed = $derived(retryable.some((job) => job.state === "failed"));

  const toggleJob = (job: QueueJob) => {
    const next = new SvelteSet(selected);
    const key = jobKey(job);
    if (next.has(key)) {
      next.delete(key);
    } else {
      next.add(key);
    }
    selected = next;
  };

  const toggleAll = () => {
    const next = new SvelteSet(selected);
    for (const job of pageRetryable) {
      if (pageSelected) {
        next.delete(jobKey(job));
      } else {
        next.add(jobKey(job));
      }
    }
    selected = next;
  };

  const resetSelection = () => {
    page = 0;
    selected = new SvelteSet();
  };

  const clearFilters = () => {
    filters = { title: "", recipient: "", status: "" };
    resetSelection();
  };

  const runRetry = async (
    body:
      | { allFailed: true }
      | { targets: { id: number; chatId: string | null }[]; confirmDuplicate?: boolean },
  ) => {
    retrying = true;
    message = "";
    try {
      const { retried } = await panelApi.retryQueue(body).promise;
      selected = new SvelteSet();
      message = `Возвращено в очередь: ${String(retried)}`;
      await queue.load(() => panelApi.queue());
    } catch {
      message = "Не удалось повторить отправку. Обнови очередь перед новой попыткой.";
    } finally {
      retrying = false;
    }
  };

  const requestRetry = (jobs: QueueJob[]) => {
    const targets = jobs.map(({ id, chatId }) => ({ id, chatId }));
    if (targets.length === 0) {
      return;
    }
    if (jobs.some((job) => job.state === "uncertain" || job.state === "sent")) {
      confirmation = { targets };
      retryDialog?.showModal();
      return;
    }
    void runRetry({ targets });
  };

  const load = () => {
    void queue.load(() => panelApi.queue());
    void poll.load(() => panelApi.poll());
  };

  onMount(() => {
    load();
    return () => {
      queue.dispose();
      poll.dispose();
    };
  });

  const checkSite = async () => {
    checking = true;
    message = "";
    try {
      await panelApi.checkPoll().promise;
      message = "Проверка сайта запущена";
      load();
    } catch {
      message = "Не удалось проверить сайт. Повтори попытку позже.";
    } finally {
      checking = false;
    }
  };

  const statuses: Record<QueueJob["state"], string> = {
    pending: "Ожидает",
    sending: "Отправляется",
    sent: "Отправлено",
    failed: "Ошибка",
    uncertain: "Не подтверждено",
  };
</script>

<PageHeading
  title="Очередь публикаций"
  description="Следите за доставкой новостей и проверяйте источник вручную."
>
  {#snippet help()}
    <HelpButton label="Как работает очередь" onclick={() => queueHelp?.showModal()} />
  {/snippet}
  {#snippet actions()}
    <Button class="h-11" disabled={checking} onclick={checkSite}>
      {checking ? "Проверяю сайт…" : "Проверить сайт"}
    </Button>
  {/snippet}
</PageHeading>

<Card.Root class="queue-surface queue-page-surface">
  <Card.Content>
    <div class="queue-actions" role="group" aria-label="Фильтры очереди">
      <label class="flex min-w-48 flex-col gap-1 text-sm">
        Новость
        <Input
          type="search"
          placeholder="Поиск по названию"
          bind:value={filters.title}
          oninput={resetSelection}
        />
      </label>
      <label class="flex min-w-44 flex-col gap-1 text-sm">
        Получатель
        <Input
          type="search"
          placeholder="Название чата"
          bind:value={filters.recipient}
          oninput={resetSelection}
        />
      </label>
      <label class="flex min-w-40 flex-col gap-1 text-sm">
        Статус
        <select
          class="h-8 rounded-lg border bg-background px-2 text-sm"
          bind:value={filters.status}
          onchange={resetSelection}
        >
          <option value="">Все статусы</option>
          {#each Object.entries(statuses) as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>
      <Button
        variant="ghost"
        size="sm"
        class="self-end"
        disabled={!filters.title && !filters.recipient && !filters.status}
        onclick={clearFilters}
      >
        Сбросить фильтры
      </Button>
    </div>
    <div class="queue-actions">
      <Button
        variant="outline"
        disabled={retrying || selectedJobs.length === 0}
        onclick={() => requestRetry(selectedJobs)}
      >
        Повторить выбранные ({selectedJobs.length})
      </Button>
      <Button
        variant="outline"
        disabled={retrying || !hasFailed}
        onclick={() => void runRetry({ allFailed: true })}
      >
        Повторить все ошибки
      </Button>
    </div>
    {#if message}<p class="action-message queue-action-message px-6" role="status">
        {message}
      </p>{/if}
    {#if queue.error && queue.data !== null}
      <p class="stale-note" role="status">
        Не удалось обновить очередь. Показаны последние загруженные данные.
      </p>
    {/if}
    <div class="queue-table-wrap">
      <table class="queue-table">
        <thead>
          <tr>
            <th class="queue-select">
              <input
                type="checkbox"
                aria-label="Выбрать доступные для повтора на этой странице"
                checked={pageSelected}
                disabled={pageRetryable.length === 0 || retrying}
                onchange={toggleAll}
              />
            </th>
            <th>Новость</th><th>Получатель</th><th>Статус</th><th>Попытки</th><th>Повтор</th><th>
              Действие
            </th>
          </tr>
        </thead>
        <tbody>
          {#if queue.loading && queue.data === null}
            <tr>
              <td class="queue-state-cell" colspan="7">
                <LoadState loading={true} error="" onRetry={load} />
              </td>
            </tr>
          {:else if queue.error && queue.data === null}
            <tr>
              <td class="queue-state-cell" colspan="7">
                <LoadState loading={false} error={queue.error} onRetry={load} />
              </td>
            </tr>
          {:else if !queue.data?.length}
            <tr>
              <td class="queue-empty-cell" colspan="7">
                <div class="queue-empty">
                  <strong>В очереди нет новостей</strong>
                  <p>Запусти проверку сайта. Новые записи появятся здесь.</p>
                </div>
              </td>
            </tr>
          {:else if view.count === 0}
            <tr>
              <td class="queue-empty-cell" colspan="7">
                <div class="queue-empty">
                  <strong>По этим фильтрам ничего не найдено</strong>
                  <Button size="sm" variant="outline" onclick={clearFilters}>
                    Сбросить фильтры
                  </Button>
                </div>
              </td>
            </tr>
          {:else}
            {#each view.jobs as job (jobKey(job))}
              <tr>
                <td class="queue-select">
                  {#if canRetry(job)}
                    <input
                      type="checkbox"
                      aria-label={`Выбрать ${job.title}`}
                      checked={selected.has(jobKey(job))}
                      disabled={retrying}
                      onchange={() => toggleJob(job)}
                    />
                  {/if}
                </td>
                <td class="news-title" data-label="Новость">
                  <a href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
                </td>
                <td data-label="Получатель">{queueRecipient(job)}</td>
                <td data-label="Статус">
                  <Badge variant={job.state === "failed" ? "destructive" : "secondary"}>
                    {statuses[job.state]}
                  </Badge>{#if job.error}<span class="error-copy">{job.error}</span>{/if}
                </td>
                <td class="number-cell" data-label="Попытки">{job.attempts}</td>
                <td data-label="Повтор">
                  {job.retryAt > 0 ? new Date(job.retryAt).toLocaleString("ru-RU") : "—"}
                </td>
                <td class="queue-row-action">
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger>
                      {#snippet child({ props })}
                        <Button
                          {...props}
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Действия для новости «${job.title}»`}
                        >
                          <Ellipsis data-icon="inline-start" />
                        </Button>
                      {/snippet}
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Content align="end" class="min-w-44">
                      <DropdownMenu.Group>
                        <DropdownMenu.Item
                          onSelect={() => {
                            sendNews = job;
                          }}
                        >
                          Отправить в чат…
                        </DropdownMenu.Item>
                        <DropdownMenu.Item
                          disabled={retrying || !canRetry(job)}
                          onSelect={() => requestRetry([job])}
                        >
                          Повторить
                        </DropdownMenu.Item>
                      </DropdownMenu.Group>
                    </DropdownMenu.Content>
                  </DropdownMenu.Root>
                </td>
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </div>
    {#if view.count > 0}
      <nav class="queue-actions justify-between" aria-label="Страницы очереди">
        <span class="text-sm text-muted-foreground">
          Записи {view.first}–{view.last} из {view.count}
        </span>
        <div class="flex flex-wrap items-center gap-2">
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
          <span class="text-sm">{view.page + 1} из {view.pageCount}</span>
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
  </Card.Content>
</Card.Root>

{#if sendNews !== null}
  <SendToChat
    news={sendNews}
    onClose={() => {
      sendNews = null;
    }}
    onQueued={(chatName) => {
      message = `Поставлено в очередь для чата «${chatName}».`;
      void queue.load(() => panelApi.queue());
    }}
  />
{/if}

<dialog
  bind:this={retryDialog}
  class="queue-confirm"
  onclose={() => {
    confirmation = null;
  }}
>
  <h2>Повторить отправку?</h2>
  <p>
    Среди выбранных есть отправленные или неподтверждённые публикации. В Telegram могут появиться
    дубликаты.
  </p>
  <div class="queue-actions">
    <Button variant="outline" onclick={() => retryDialog?.close()}>Отмена</Button>
    <Button
      onclick={() => {
        const targets = confirmation?.targets;
        retryDialog?.close();
        if (targets) {
          void runRetry({ targets, confirmDuplicate: true });
        }
      }}
    >
      Повторить
    </Button>
  </div>
</dialog>

<footer class="queue-footer">
  <span>
    Последний успех · {poll.data?.lastSuccessAt
      ? formatPollTime(poll.data.lastSuccessAt)
      : "ещё не было"}
  </span>
  <span>
    Следующая проверка · {poll.data?.latest
      ? formatPollTime(poll.data.latest.nextCheckAt)
      : "нет данных"}
  </span>
  <span>API · {poll.error ? "ошибка" : poll.loading ? "загрузка" : "доступен"}</span>
</footer>

<dialog bind:this={queueHelp} class="queue-confirm" aria-labelledby="queue-help-title">
  <h2 id="queue-help-title">Как работает очередь</h2>
  <ul class="flex list-disc flex-col gap-2 pl-5 text-sm">
    <li>«Проверить сайт» ищет новые новости.</li>
    <li>В меню строки «Отправить в чат…» добавляет новость в очередь выбранного чата.</li>
    <li>«Повторить» ставит отправку в очередь для прежнего получателя.</li>
  </ul>
  <div class="queue-actions">
    <Button type="button" onclick={() => queueHelp?.close()}>Понятно</Button>
  </div>
</dialog>
