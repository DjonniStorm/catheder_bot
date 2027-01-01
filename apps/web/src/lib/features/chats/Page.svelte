<script lang="ts">
  import { onMount } from "svelte";

  import type { NewsFilters, TelegramChat } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import HelpButton from "$lib/components/ui/HelpButton.svelte";
  import { Badge } from "$lib/components/ui/badge";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as Table from "$lib/components/ui/table";

  import { Resource } from "../resource.svelte";
  import Subscription from "./Subscription.svelte";

  const chats = new Resource<TelegramChat[]>();
  let selected = $state<TelegramChat | null>(null);
  let helpOpen = $state(false);
  let helpDialog = $state<HTMLDialogElement>();

  $effect(() => {
    if (helpOpen && helpDialog) {
      helpDialog.showModal();
    }
  });

  const load = () => chats.load(() => panelApi.chats());

  onMount(() => {
    void load();
    return () => chats.dispose();
  });

  const saved = (enabled: boolean, filters: NewsFilters) => {
    if (chats.data && selected) {
      chats.data = chats.data.map((chat) =>
        chat.id === selected.id ? { ...chat, enabled, filters } : chat,
      );
    }
    selected = null;
  };
</script>

<PageHeading
  title="Telegram-чаты"
  description="Группы и каналы, в которых Telegram сообщил об изменении статуса бота."
>
  {#snippet help()}
    <HelpButton
      label="Как подключить чат"
      onclick={() => {
        helpOpen = true;
      }}
    />
  {/snippet}
  {#snippet actions()}
    <Button
      class="h-11 chat-add-button"
      onclick={() => {
        helpOpen = true;
      }}
    >
      Добавить бота в чат
    </Button>
  {/snippet}
</PageHeading>

<Card.Root class="queue-surface">
  <Card.Content>
    {#if chats.error && chats.data !== null}
      <p class="stale-note" role="status">
        Не удалось обновить список. Показаны последние полученные данные.
      </p>
    {/if}
    <div class="queue-table-wrap">
      <Table.Root class="directory-table">
        <Table.Header>
          <Table.Row>
            <Table.Head>Чат</Table.Head><Table.Head>Тип</Table.Head><Table.Head>Права</Table.Head>
            <Table.Head>Подписка</Table.Head><Table.Head>Обновлён</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#if chats.loading && chats.data === null}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-state-cell">
                <LoadState loading={true} error="" onRetry={load} />
              </Table.Cell>
            </Table.Row>
          {:else if chats.error && chats.data === null}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-state-cell">
                <LoadState loading={false} error={chats.error} onRetry={load} />
              </Table.Cell>
            </Table.Row>
          {:else if !chats.data?.length}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-empty-cell">
                <div class="directory-empty">
                  <strong>Пока нет подключённых чатов</strong>
                  <p>Добавьте бота в группу или канал и разрешите ему отправлять сообщения.</p>
                </div>
              </Table.Cell>
            </Table.Row>
          {:else}
            {#each chats.data as chat (chat.id)}
              <Table.Row>
                <Table.Cell data-label="Чат">
                  <strong>{chat.title ?? chat.id}</strong>{#if chat.username}<div class="muted">
                      @{chat.username}
                    </div>{/if}
                </Table.Cell>
                <Table.Cell data-label="Тип">{chat.type}</Table.Cell>
                <Table.Cell data-label="Права">
                  <Badge variant={chat.canSend ? "secondary" : "destructive"}>
                    {chat.canSend ? "Можно писать" : "Нет прав"}
                  </Badge>
                </Table.Cell>
                <Table.Cell data-label="Подписка">
                  <Button
                    variant="outline"
                    size="sm"
                    onclick={() => {
                      selected = chat;
                    }}
                  >
                    {chat.enabled ? "Настроена" : "Настроить"}
                  </Button>
                </Table.Cell>
                <Table.Cell data-label="Обновлён">
                  {new Date(chat.updatedAt).toLocaleString("ru-RU")}
                </Table.Cell>
              </Table.Row>
            {/each}
          {/if}
        </Table.Body>
      </Table.Root>
    </div>
  </Card.Content>
</Card.Root>

{#if selected}
  <Subscription
    chat={selected}
    onClose={() => {
      selected = null;
    }}
    onSave={saved}
  />
{/if}

{#if helpOpen}
  <dialog
    class="help-dialog"
    bind:this={helpDialog}
    onclose={() => {
      helpOpen = false;
    }}
  >
    <h2>Подключение чата</h2>
    <p>
      Добавь бота в группу или канал в Telegram и разреши ему отправлять сообщения. Чат появится
      здесь после события от Telegram.
    </p>
    <ol>
      <li>Добавь бота как участника.</li>
      <li>Выдай права на публикацию.</li>
      <li>Настрой подписку в этой таблице.</li>
    </ol>
    <Button
      onclick={() => {
        helpDialog?.close();
      }}
    >
      Понятно
    </Button>
  </dialog>
{/if}
