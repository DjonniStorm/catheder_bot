<script lang="ts">
  import { onMount } from "svelte";

  import type { NotificationAdmin } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import HelpButton from "$lib/components/ui/HelpButton.svelte";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as Dialog from "$lib/components/ui/dialog";
  import { Input } from "$lib/components/ui/input";

  import { Resource } from "../resource.svelte";

  const admins = new Resource<NotificationAdmin[]>();
  let url = $state("");
  let helpOpen = $state(false);
  let busy = $state(false);
  let message = $state("");
  let inviteFailed = $state(false);
  const refresh = () => admins.load(() => panelApi.notificationAdmins());

  onMount(() => {
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 5000);
    return () => {
      clearInterval(timer);
      admins.dispose();
    };
  });

  const invite = async (): Promise<void> => {
    inviteFailed = false;
    busy = true;
    message = "";
    try {
      url = (await panelApi.inviteAdmin().promise).url;
    } catch {
      inviteFailed = true;
      message =
        "Не удалось создать ссылку. Проверьте, что активный бот отмечен для уведомлений и у него есть токен.";
    } finally {
      busy = false;
    }
  };

  const remove = async (id: string): Promise<void> => {
    inviteFailed = false;
    busy = true;
    message = "";
    try {
      await panelApi.removeAdmin(id).promise;
      await refresh();
    } catch {
      message = "Не удалось отключить аккаунт.";
    } finally {
      busy = false;
    }
  };
</script>

<PageHeading title="Подключение админов" description="Аккаунты для уведомлений в Telegram." />

<Card.Root class="max-w-2xl">
  <Card.Header>
    <div class="flex items-center gap-2">
      <Card.Title>Одноразовая ссылка</Card.Title>
      <HelpButton
        label="Как подключить аккаунт для уведомлений"
        onclick={() => {
          helpOpen = true;
        }}
      />
    </div>
    <Card.Description>
      Подключите Telegram-аккаунт для уведомлений о неподтверждённой доставке.
    </Card.Description>
  </Card.Header>
  <Card.Content class="grid gap-3">
    <div>
      <Button
        disabled={busy}
        onclick={() => {
          void invite();
        }}
      >
        Создать ссылку
      </Button>
    </div>
    {#if url}
      <label class="grid gap-1 text-sm">
        Ссылка действует 15 минут<Input readonly value={url} />
      </label>
      <div>
        <Button variant="outline" href={url} target="_blank" rel="noreferrer">
          Открыть в Telegram
        </Button>
      </div>
    {/if}
    {#if message}<p class="error-copy" role="alert">{message}</p>{/if}
    {#if inviteFailed}
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" href="#bots">Выбрать бота для уведомлений</Button>
        <Button variant="ghost" href="#settings">Открыть настройки токена</Button>
      </div>
    {/if}
  </Card.Content>
</Card.Root>

<Card.Root class="mt-4 max-w-2xl">
  <Card.Header><Card.Title>Подключённые аккаунты</Card.Title></Card.Header>
  <Card.Content>
    {#if admins.data === null}
      <LoadState
        loading={admins.loading}
        error={admins.error}
        onRetry={() => {
          void refresh();
        }}
      />
    {:else}
      <ul class="grid gap-2">
        {#each admins.data as admin (admin.id)}
          <li class="flex items-center justify-between gap-3 border-b border-border py-2">
            {admin.name}
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onclick={() => {
                void remove(admin.id);
              }}
            >
              Отключить
            </Button>
          </li>
        {:else}
          <li class="text-sm text-muted-foreground">Аккаунты пока не подключены.</li>
        {/each}
      </ul>
    {/if}
  </Card.Content>
</Card.Root>

<Dialog.Root bind:open={helpOpen}>
  <Dialog.Content>
    <Dialog.Header>
      <Dialog.Title>Подключение админов</Dialog.Title>
      <Dialog.Description>
        В разделе «Боты» отметьте активного бота для уведомлений.
      </Dialog.Description>
    </Dialog.Header>
    <ol class="list-decimal space-y-2 pl-5 text-sm">
      <li>Создайте одноразовую ссылку для нужного аккаунта.</li>
      <li>Откройте ссылку и нажмите Start в Telegram.</li>
      <li>
        Проверьте, что аккаунт появился в списке. Для следующего аккаунта создайте новую ссылку.
      </li>
    </ol>
  </Dialog.Content>
</Dialog.Root>
