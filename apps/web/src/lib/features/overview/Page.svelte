<script lang="ts">
  import { CircleHelp } from "@lucide/svelte";
  import { onMount } from "svelte";

  import type { PollState, QueueJob, TelegramSettings } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import { Badge } from "$lib/components/ui/badge";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";

  import { Resource } from "../resource.svelte";

  const queue = new Resource<QueueJob[]>();
  const poll = new Resource<PollState>();
  const settings = new Resource<TelegramSettings>();
  let checking = $state(false);
  let checkMessage = $state("");
  let retryHelp = $state<HTMLDialogElement>();
  const latest = $derived(poll.data?.latest);
  const statusText = $derived(
    latest === undefined
      ? "Проверка ещё не завершена"
      : latest.ok
        ? "Последняя проверка прошла успешно"
        : (latest.error ?? "Проверка завершилась ошибкой"),
  );

  const load = () => {
    void queue.load(() => panelApi.queue());
    void poll.load(() => panelApi.poll());
    void settings.load(() => panelApi.settings());
  };
  onMount(() => {
    load();
    return () => {
      queue.dispose();
      poll.dispose();
      settings.dispose();
    };
  });

  const checkSite = async () => {
    checking = true;
    checkMessage = "";
    try {
      await panelApi.checkPoll().promise;
      checkMessage = "Проверка запущена";
      await poll.load(() => panelApi.poll());
      await queue.load(() => panelApi.queue());
    } catch {
      checkMessage = "Не удалось проверить сайт. Повтори попытку позже.";
    } finally {
      checking = false;
    }
  };

  const statusLabel = (job: QueueJob) =>
    ({
      pending: "Ожидает",
      sending: "Отправляется",
      sent: "Отправлено",
      failed: "Ошибка",
      uncertain: "Не подтверждено",
    })[job.state];
</script>

<section class="poll-panel">
  <div class="poll-copy">
    <h1>Опрос сайта</h1>
    {#if latest}
      <p>
        {statusText}. Последний успех: {poll.data?.lastSuccessAt
          ? new Date(poll.data.lastSuccessAt).toLocaleString("ru-RU")
          : "ещё не было"}.
      </p>
      {#if latest.nextCheckAt}<p class="meta">
          Следующая проверка · {new Date(latest.nextCheckAt).toLocaleString("ru-RU")}
        </p>{/if}
    {:else}
      <p>{statusText}</p>
    {/if}
    {#if poll.error}<p class="error-copy" role="alert">{poll.error}</p>{/if}
    {#if checkMessage}<p class="action-message" role="status">{checkMessage}</p>{/if}
  </div>
  <Button disabled={checking} onclick={checkSite}>
    {checking ? "Проверяю сайт…" : "Проверить сайт"}
  </Button>
</section>

<div class="queue-heading">
  <h2><a href="#queue">Очередь публикаций</a></h2>
  <Button
    variant="ghost"
    size="icon"
    aria-label="Как повторить отправку"
    aria-haspopup="dialog"
    onclick={() => retryHelp?.showModal()}
  >
    <CircleHelp size={18} />
  </Button>
</div>
<dialog bind:this={retryHelp} class="queue-confirm" aria-labelledby="overview-retry-help">
  <h2 id="overview-retry-help">Как повторить отправку</h2>
  <ol class="list-decimal space-y-2 pl-5">
    <li>Открой очередь публикаций.</li>
    <li>Нажми «Повторить» в строке или отметь несколько строк и нажми «Повторить выбранные».</li>
    <li>Подтверди повтор, если новость уже могла появиться в Telegram.</li>
  </ol>
  <p class="mt-3">Чтобы очередь отправляла новости, включи автопубликацию в настройках Telegram.</p>
  <div class="queue-actions">
    <Button variant="outline" onclick={() => retryHelp?.close()}>Закрыть</Button>
    <Button href="#queue" onclick={() => retryHelp?.close()}>Открыть очередь</Button>
  </div>
</dialog>
<Card.Root class="queue-surface">
  <Card.Content>
    {#if queue.loading && queue.data === null}
      <div class="queue-loading" role="status">Загружаем очередь…</div>
    {:else if queue.error && queue.data === null}
      <LoadState
        loading={false}
        error={queue.error}
        onRetry={() => {
          void queue.load(() => panelApi.queue());
        }}
      />
    {:else if !queue.data?.length}
      <div class="queue-empty">
        <p>Новые публикации появятся здесь после проверки сайта.</p>
      </div>
    {:else}
      {#if queue.error}<p class="stale-note" role="status">
          Не удалось обновить очередь. Показаны последние загруженные данные.
        </p>{/if}
      <div class="queue-table-wrap">
        <table class="queue-table">
          <thead>
            <tr>
              <th>Новость</th><th>Получатель</th><th>Статус</th><th>Попытки</th><th>Повтор</th>
            </tr>
          </thead>
          <tbody>
            {#each queue.data as job (job.id + ":" + (job.chatId ?? "default"))}
              <tr>
                <td class="news-title" data-label="Новость">
                  <a href={job.url} target="_blank" rel="noreferrer">{job.title}</a>
                </td>
                <td data-label="Получатель">{job.chatId ?? "Основной канал"}</td>
                <td data-label="Статус">
                  <Badge variant={job.state === "failed" ? "destructive" : "secondary"}>
                    {statusLabel(job)}
                  </Badge>{#if job.error}<span class="error-copy">{job.error}</span>{/if}
                </td>
                <td class="number-cell" data-label="Попытки">{job.attempts}</td>
                <td data-label="Повтор">
                  {job.retryAt > 0 ? new Date(job.retryAt).toLocaleString("ru-RU") : "—"}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </Card.Content>
</Card.Root>

<div class="home-footer">
  <p>{settings.data?.enabled ? "Автопубликация включена" : "Автопубликация выключена"}</p>
  {#if settings.error}<span class="error-copy">
      Не удалось загрузить настройки публикации.
    </span>{/if}
  <a href="#chats">Telegram-чаты</a><a href="#users">Пользователи</a><a href="#events">
    События Telegram
  </a>
  <span class="help-hint">
    <CircleHelp size={15} /> Проверка ищет новые новости. Статус доставки смотри в очереди.
  </span>
</div>
