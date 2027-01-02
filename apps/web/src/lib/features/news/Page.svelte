<script lang="ts">
  import { onMount } from "svelte";

  import type { CatalogNews, NewsDistribution } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as Dialog from "$lib/components/ui/dialog";
  import { Input } from "$lib/components/ui/input";
  import * as Table from "$lib/components/ui/table";

  import SendToChat from "../queue/SendToChat.svelte";
  import { Resource } from "../resource.svelte";

  const catalog = new Resource<{ items: CatalogNews[]; total: number }>();
  const details = new Resource<{ news: CatalogNews; distribution: NewsDistribution }>();
  let search = $state("");
  let query = $state("");
  let page = $state(1);
  let detailOpen = $state(false);
  let sending = $state<CatalogNews | null>(null);
  let message = $state("");
  const total = $derived(catalog.data?.total ?? 0);
  const load = () => catalog.load(() => panelApi.catalog(query, page));

  onMount(() => {
    void load();
    return () => {
      catalog.dispose();
      details.dispose();
    };
  });

  const searchNews = (event: SubmitEvent): void => {
    event.preventDefault();
    query = search.trim();
    page = 1;
    void load();
  };

  const goTo = (target: number): void => {
    page = target;
    void load();
  };

  const openNews = (news: CatalogNews): void => {
    details.data = null;
    detailOpen = true;
    void details.load(() => panelApi.catalogNews(news.id));
  };
</script>

<PageHeading title="Новости" description="Материалы сайта кафедры, включая ещё не отправленные." />
<form class="mb-4 flex flex-wrap items-end gap-2" onsubmit={searchNews}>
  <label class="flex min-w-56 flex-col gap-1 text-sm">
    Поиск по названию
    <Input
      type="search"
      maxlength={150}
      placeholder="Расписание консультаций"
      bind:value={search}
    />
  </label>
  <Button type="submit" variant="outline">Найти</Button>
</form>
{#if message}<p role="status" class="mb-4 text-sm">{message}</p>{/if}

<Card.Root>
  <Card.Content>
    {#if catalog.loading || catalog.error}
      <LoadState loading={catalog.loading} error={catalog.error} onRetry={() => void load()} />
    {:else if !catalog.data?.items.length}
      <p class="py-6 text-sm text-muted-foreground">Новостей по этому запросу нет.</p>
    {:else}
      <Table.Root>
        <Table.Header>
          <Table.Row>
            <Table.Head>Новость</Table.Head><Table.Head>Источник</Table.Head><Table.Head>
              Дата
            </Table.Head><Table.Head>Действие</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#each catalog.data.items as news (news.id)}
            <Table.Row>
              <Table.Cell class="max-w-md whitespace-normal">
                <Button
                  variant="link"
                  class="block h-auto max-w-full whitespace-normal px-0 text-left"
                  onclick={() => openNews(news)}
                >
                  {news.title}
                </Button>
              </Table.Cell>
              <Table.Cell>Сайт кафедры</Table.Cell>
              <Table.Cell>{news.publishedAt?.replace("T", " ") ?? "—"}</Table.Cell>
              <Table.Cell>
                <Button
                  size="sm"
                  variant="outline"
                  onclick={() => {
                    sending = news;
                  }}
                >
                  Отправить в чат…
                </Button>
              </Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      </Table.Root>
    {/if}
  </Card.Content>
  {#if total > 0}
    <Card.Footer class="flex flex-wrap justify-between gap-2">
      <span class="text-sm text-muted-foreground">
        Записи {(page - 1) * 10 + 1}–{Math.min(page * 10, total)} из {total}
      </span>
      <div class="flex items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={page === 1 || catalog.loading}
          onclick={() => goTo(page - 1)}
        >
          Назад
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={page * 10 >= total || catalog.loading}
          onclick={() => goTo(page + 1)}
        >
          Далее
        </Button>
      </div>
    </Card.Footer>
  {/if}
</Card.Root>

<Dialog.Root bind:open={detailOpen}>
  <Dialog.Content class="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
    <Dialog.Header>
      <Dialog.Title>{details.data?.news.title ?? "Новость"}</Dialog.Title>
      <Dialog.Description>Сайт кафедры</Dialog.Description>
    </Dialog.Header>
    {#if details.data}
      {const { news, distribution } = $derived(details.data)}
      <p class="whitespace-pre-line text-sm">{news.text}</p>
      <p class="text-sm">Доставок в очереди и истории · {distribution.deliveries}</p>
      {#if distribution.excluded.length}
        <ul class="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
          {#each distribution.excluded as excluded, index (index)}
            <li>{excluded.chat} · {excluded.reason}</li>
          {/each}
        </ul>
      {/if}
      <Dialog.Footer>
        <Button variant="outline" href={news.url} target="_blank" rel="noreferrer">
          Открыть источник
        </Button>
        <Button
          onclick={() => {
            detailOpen = false;
            sending = news;
          }}
        >
          Отправить в чат…
        </Button>
      </Dialog.Footer>
    {:else if details.loading}
      <p class="text-sm">Загружаем новость…</p>
    {:else}
      <p class="error-copy" role="alert">{details.error}</p>
    {/if}
  </Dialog.Content>
</Dialog.Root>

{#if sending}
  <SendToChat
    news={sending}
    enqueue={(id, chatId) => panelApi.sendCatalogNews(id, chatId)}
    onClose={() => {
      sending = null;
    }}
    onQueued={(chat) => {
      message = `Поставлено в очередь для чата «${chat}».`;
    }}
  />
{/if}
