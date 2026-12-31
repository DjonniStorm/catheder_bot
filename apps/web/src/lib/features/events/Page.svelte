<script lang="ts">
  import { onMount } from "svelte";

  import type { TelegramEvent } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import * as Card from "$lib/components/ui/card";
  import * as Table from "$lib/components/ui/table";

  import { Resource } from "../resource.svelte";

  const events = new Resource<TelegramEvent[]>();
  const load = () => events.load(() => panelApi.events());

  onMount(() => {
    void load();
    return () => events.dispose();
  });
</script>

<PageHeading title="События Telegram" description="Входящие updates, которые принял API." />

<Card.Root class="queue-surface">
  <Card.Content>
    {#if events.error && events.data !== null}
      <p class="stale-note" role="status">
        Не удалось обновить журнал. Показаны последние полученные данные.
      </p>
    {/if}
    <div class="queue-table-wrap">
      <Table.Root class="directory-table">
        <Table.Header>
          <Table.Row>
            <Table.Head>Получено</Table.Head><Table.Head>Тип события</Table.Head>
            <Table.Head>Чат</Table.Head><Table.Head>Пользователь</Table.Head>
            <Table.Head>Update ID</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#if events.loading && events.data === null}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-state-cell">
                <LoadState loading={true} error="" onRetry={load} />
              </Table.Cell>
            </Table.Row>
          {:else if events.error && events.data === null}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-state-cell">
                <LoadState loading={false} error={events.error} onRetry={load} />
              </Table.Cell>
            </Table.Row>
          {:else if !events.data?.length}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-empty-cell">
                <div class="directory-empty">
                  <strong>Журнал пока пуст</strong>
                  <p>События появятся после подключения webhook.</p>
                </div>
              </Table.Cell>
            </Table.Row>
          {:else}
            {#each events.data as event (event.updateId)}
              <Table.Row>
                <Table.Cell data-label="Получено">
                  {new Date(event.receivedAt).toLocaleString("ru-RU")}
                </Table.Cell>
                <Table.Cell data-label="Тип события">{event.type}</Table.Cell>
                <Table.Cell data-label="Чат">{event.chatId ?? "—"}</Table.Cell>
                <Table.Cell data-label="Пользователь">{event.userId ?? "—"}</Table.Cell>
                <Table.Cell data-label="Update ID" class="number-cell">{event.updateId}</Table.Cell>
              </Table.Row>
            {/each}
          {/if}
        </Table.Body>
      </Table.Root>
    </div>
  </Card.Content>
</Card.Root>
