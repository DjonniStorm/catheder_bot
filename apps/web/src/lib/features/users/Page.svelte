<script lang="ts">
  import { Search } from "@lucide/svelte";
  import { onMount } from "svelte";

  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import { Input } from "$lib/components/ui/input";
  import * as Table from "$lib/components/ui/table";

  import { UsersModel } from "./model.svelte";

  const model = new UsersModel();

  onMount(() => {
    void model.load();
    return () => model.users.dispose();
  });
</script>

<PageHeading
  title="Пользователи"
  description="Люди, которых бот увидел во входящих событиях Telegram."
/>

<Card.Root class="queue-surface">
  <Card.Content>
    {#if model.users.error && model.users.data !== null}
      <p class="stale-note" role="status">
        Не удалось обновить список. Показаны последние полученные данные.
      </p>
    {/if}
    {#if model.users.data?.length}
      <div class="user-toolbar">
        <div class="filter-row">
          <Search size={16} />
          <Input
            placeholder="Имя, username или ID"
            bind:value={model.query}
            oninput={() => {
              model.page = 0;
            }}
          />
        </div>
      </div>
    {/if}
    <div class="queue-table-wrap">
      <Table.Root class="directory-table">
        <Table.Header>
          <Table.Row>
            <Table.Head>Имя</Table.Head><Table.Head>Username</Table.Head>
            <Table.Head>Telegram ID</Table.Head><Table.Head>Первый контакт</Table.Head>
            <Table.Head>Последний контакт</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {#if model.users.loading && model.users.data === null}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-state-cell">
                <LoadState loading={true} error="" onRetry={() => void model.load()} />
              </Table.Cell>
            </Table.Row>
          {:else if model.users.error && model.users.data === null}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-state-cell">
                <LoadState
                  loading={false}
                  error={model.users.error}
                  onRetry={() => void model.load()}
                />
              </Table.Cell>
            </Table.Row>
          {:else if model.filtered.length === 0}
            <Table.Row>
              <Table.Cell colspan={5} class="directory-empty-cell">
                <div class="directory-empty">
                  <strong>
                    {model.users.data?.length
                      ? "Пользователи не найдены"
                      : "Пока нет пользователей"}
                  </strong>
                  <p>
                    {model.users.data?.length
                      ? "Измени запрос поиска и попробуй снова."
                      : "Записи появятся после взаимодействия с ботом."}
                  </p>
                </div>
              </Table.Cell>
            </Table.Row>
          {:else}
            {#each model.visible as user (user.id)}
              <Table.Row>
                <Table.Cell data-label="Имя">
                  <strong>
                    {[user.firstName, user.lastName].filter(Boolean).join(" ") || "Без имени"}
                  </strong>
                </Table.Cell>
                <Table.Cell data-label="Username">
                  {user.username ? "@" + user.username : "—"}
                </Table.Cell>
                <Table.Cell data-label="Telegram ID" class="number-cell">{user.id}</Table.Cell>
                <Table.Cell data-label="Первый контакт">
                  {new Date(user.firstSeenAt).toLocaleString("ru-RU")}
                </Table.Cell>
                <Table.Cell data-label="Последний контакт">
                  {new Date(user.lastSeenAt).toLocaleString("ru-RU")}
                </Table.Cell>
              </Table.Row>
            {/each}
          {/if}
        </Table.Body>
      </Table.Root>
    </div>
    {#if model.users.data?.length}
      <div class="pagination">
        <span>Найдено: {model.filtered.length}</span>
        <Button
          variant="outline"
          size="sm"
          disabled={model.page === 0}
          onclick={() => {
            model.page -= 1;
          }}
        >
          Назад
        </Button>
        <span>{model.page + 1}</span>
        <Button
          variant="outline"
          size="sm"
          disabled={(model.page + 1) * model.pageSize >= model.filtered.length}
          onclick={() => {
            model.page += 1;
          }}
        >
          Далее
        </Button>
      </div>
    {/if}
  </Card.Content>
</Card.Root>
