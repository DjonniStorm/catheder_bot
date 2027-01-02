<script lang="ts">
  import { onMount } from "svelte";
  import { z } from "zod";

  import type { NewsSourceSummary, PanelBot } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import { Badge } from "$lib/components/ui/badge";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as Field from "$lib/components/ui/field";
  import { Input } from "$lib/components/ui/input";
  import { formatPollTime } from "$lib/poll-time";

  import { Resource } from "../resource.svelte";

  let { bots }: { bots: PanelBot[] } = $props();
  const sources = new Resource<NewsSourceSummary[]>();
  const intervalId = $props.id();
  let interval = $state<number | undefined>();
  let checking = $state(false);
  let saving = $state(false);
  let message = $state("");
  const source = $derived(sources.data?.[0]);
  const assigned = $derived(
    bots.filter((bot) => source?.botIds.includes(bot.id)).map(({ name }) => name),
  );
  const load = () => sources.load(() => panelApi.sources());

  onMount(() => {
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 15_000);
    return () => {
      window.clearInterval(timer);
      sources.dispose();
    };
  });

  const check = async (): Promise<void> => {
    checking = true;
    try {
      await panelApi.checkPoll().promise;
      message = "Проверка источника запущена.";
      await load();
    } catch {
      message = "Не удалось запустить проверку. Возможно, она уже идёт.";
    } finally {
      checking = false;
    }
  };

  const save = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const value = z.int().min(1).max(1440).safeParse(interval);
    if (!value.success) {
      message = "Укажи целое число от 1 до 1440 минут.";
      return;
    }
    saving = true;
    try {
      await panelApi.savePollInterval(value.data).promise;
      interval = undefined;
      await load();
      message = "Интервал сохранён. Применится после ближайшей проверки.";
    } catch {
      message = "Не удалось сохранить интервал.";
    } finally {
      saving = false;
    }
  };
</script>

<PageHeading title="Источники" description="Один опрос сайта для всех подключённых ботов." />
{#if source}
  <div class="grid gap-4">
    <Card.Root>
      <Card.Header>
        <Card.Title>{source.name}</Card.Title>
        <Card.Description>
          <a href={source.url} target="_blank" rel="noreferrer" class="break-all underline">
            {source.url}
          </a>
        </Card.Description>
        <Card.Action>
          <Button disabled={checking} onclick={check}>
            {checking ? "Проверяю…" : "Проверить сейчас"}
          </Button>
        </Card.Action>
      </Card.Header>
      <Card.Content class="flex flex-col gap-3 text-sm">
        {#if source.poll.latest}
          <Badge variant={source.poll.latest.ok ? "secondary" : "destructive"}>
            {source.poll.latest.ok ? "Опрос успешен" : "Ошибка опроса"}
          </Badge>
          <p>Последняя проверка · {formatPollTime(source.poll.latest.checkedAt)}</p>
          <p>Следующая проверка · {formatPollTime(source.poll.latest.nextCheckAt)}</p>
          {#if source.poll.latest.error}<p class="error-copy">{source.poll.latest.error}</p>{/if}
        {:else}
          <p class="text-muted-foreground">Первой проверки ещё не было.</p>
        {/if}
        <p>Боты · {assigned.length ? assigned.join(", ") : "Источник ещё не назначен"}</p>
      </Card.Content>
    </Card.Root>
    <Card.Root class="max-w-lg">
      <Card.Header><Card.Title>Интервал опроса</Card.Title></Card.Header>
      <Card.Content>
        <form class="flex flex-wrap items-end gap-3" onsubmit={save}>
          <Field.Field class="flex-1">
            <Field.Label for={intervalId}>Минуты</Field.Label>
            <Input
              id={intervalId}
              type="number"
              min={1}
              max={1440}
              required
              placeholder={String(source.intervalMinutes ?? 5)}
              bind:value={interval}
            />
          </Field.Field>
          <Button type="submit" variant="outline" disabled={saving}>Сохранить</Button>
        </form>
      </Card.Content>
    </Card.Root>
  </div>
{:else}
  <LoadState loading={sources.loading} error={sources.error} onRetry={() => void load()} />
{/if}
{#if message}<p class="mt-4 text-sm" role="status">{message}</p>{/if}
