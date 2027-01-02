<script lang="ts">
  import { Ellipsis } from "@lucide/svelte";
  import { z } from "zod";

  import type { PanelBot } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import * as AlertDialog from "$lib/components/ui/alert-dialog";
  import { Badge } from "$lib/components/ui/badge";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as Dialog from "$lib/components/ui/dialog";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
  import * as Field from "$lib/components/ui/field";
  import { Input } from "$lib/components/ui/input";
  import { Switch } from "$lib/components/ui/switch";
  import { selectBot } from "$lib/navigation";

  type Patch = Partial<Pick<PanelBot, "name" | "active" | "hidden" | "notifiesAdmins">>;

  let {
    bots,
    loading,
    error,
    onRefresh,
  }: {
    bots: PanelBot[];
    loading: boolean;
    error: string;
    onRefresh: () => Promise<void>;
  } = $props();
  const nameId = $props.id();
  const nameSchema = z.string().trim().min(1).max(100);
  let showHidden = $state(false);
  let editing = $state<PanelBot | null>(null);
  let nameOpen = $state(false);
  let name = $state("");
  let nameError = $state("");
  let disableTarget = $state<PanelBot | null>(null);
  let disableOpen = $state(false);
  let busy = $state(false);
  let message = $state("");
  const visible = $derived(bots.filter((bot) => showHidden || !bot.hidden));

  const editName = (bot: PanelBot | null): void => {
    editing = bot;
    name = bot?.name ?? "";
    nameError = "";
    nameOpen = true;
  };

  const saveName = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    const parsed = nameSchema.safeParse(name);
    if (!parsed.success) {
      nameError = "Введите название от 1 до 100 символов.";
      return;
    }
    busy = true;
    nameError = "";
    try {
      if (editing === null) {
        const bot = await panelApi.createBot(parsed.data).promise;
        await onRefresh();
        selectBot(bot.id, "settings");
      } else {
        await panelApi.updateBot(editing.id, { name: parsed.data }).promise;
        await onRefresh();
      }
      nameOpen = false;
    } catch {
      nameError = "Не удалось сохранить бота.";
    } finally {
      busy = false;
    }
  };

  const update = async (bot: PanelBot, patch: Patch): Promise<void> => {
    busy = true;
    message = "";
    try {
      const { notifications } = await panelApi.updateBot(bot.id, patch).promise;
      if (patch.active === false) {
        message = `Бот отключён. Уведомления доставлены: ${String(notifications.sent)}. Не доставлены: ${String(notifications.failed)}.`;
      }
      await onRefresh();
    } catch {
      message = "Не удалось обновить настройки бота.";
    } finally {
      busy = false;
    }
  };
</script>

<PageHeading
  title="Боты"
  description="Управляйте ботами и выбирайте, кто отправляет уведомления администраторам."
>
  {#snippet actions()}
    <Button disabled={busy} onclick={() => editName(null)}>Добавить бота</Button>
  {/snippet}
</PageHeading>

<label class="mb-4 inline-flex items-center gap-2 text-sm">
  <Switch bind:checked={showHidden} />
  Показать скрытых
</label>

{#if message}<p class="mb-4 text-sm" role="status">{message}</p>{/if}
{#if loading || error}
  <LoadState {loading} {error} onRetry={() => void onRefresh()} />
{:else if visible.length === 0}
  <p class="text-sm text-muted-foreground">В списке нет ботов.</p>
{:else}
  <div class="grid gap-4 md:grid-cols-2">
    {#each visible as bot (bot.id)}
      <Card.Root>
        <Card.Header>
          <Card.Title>{bot.name}</Card.Title>
          <Card.Description>{bot.hasToken ? "Токен задан" : "Требуется токен"}</Card.Description>
          <Card.Action>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                {#snippet child({ props })}
                  <Button
                    {...props}
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Действия бота «${bot.name}»`}
                    disabled={busy}
                  >
                    <Ellipsis data-icon="inline-start" />
                  </Button>
                {/snippet}
              </DropdownMenu.Trigger>
              <DropdownMenu.Content align="end" class="min-w-52">
                <DropdownMenu.Group>
                  <DropdownMenu.Item onSelect={() => editName(bot)}>
                    Переименовать
                  </DropdownMenu.Item>
                  <DropdownMenu.Item onSelect={() => void update(bot, { hidden: !bot.hidden })}>
                    {bot.hidden ? "Показать в списке" : "Скрыть в панели"}
                  </DropdownMenu.Item>
                  {#if bot.active}
                    <DropdownMenu.Item
                      onSelect={() => {
                        disableTarget = bot;
                        disableOpen = true;
                      }}
                    >
                      Отключить бота
                    </DropdownMenu.Item>
                  {:else}
                    <DropdownMenu.Item onSelect={() => void update(bot, { active: true })}>
                      Включить бота
                    </DropdownMenu.Item>
                  {/if}
                </DropdownMenu.Group>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
          </Card.Action>
        </Card.Header>
        <Card.Content class="flex flex-wrap gap-2">
          <Badge variant={bot.active ? "secondary" : "outline"}>
            {bot.active ? "Активен" : "Отключён"}
          </Badge>
          {#if bot.hidden}<Badge variant="outline">Скрыт</Badge>{/if}
          <label class="flex basis-full items-center gap-2 text-sm">
            <Switch
              checked={bot.notifiesAdmins}
              disabled={busy}
              onCheckedChange={(checked) => void update(bot, { notifiesAdmins: checked })}
            />
            Уведомлять админов
          </label>
        </Card.Content>
        <Card.Footer>
          <Button variant="outline" onclick={() => selectBot(bot.id, "settings")}>Настроить</Button>
        </Card.Footer>
      </Card.Root>
    {/each}
  </div>
{/if}

<Dialog.Root bind:open={nameOpen}>
  <Dialog.Content>
    <Dialog.Header>
      <Dialog.Title>{editing === null ? "Добавить бота" : "Переименовать бота"}</Dialog.Title>
      <Dialog.Description>
        {editing === null
          ? "После сохранения откроются настройки токена."
          : "Название видно в веб-панели."}
      </Dialog.Description>
    </Dialog.Header>
    <form class="flex flex-col gap-4" onsubmit={saveName}>
      <Field.Field data-invalid={nameError !== ""}>
        <Field.Label for={nameId}>Название бота</Field.Label>
        <Input
          id={nameId}
          maxlength={100}
          required
          bind:value={name}
          disabled={busy}
          aria-invalid={nameError !== ""}
        />
        {#if nameError}<Field.Error>{nameError}</Field.Error>{/if}
      </Field.Field>
      <Dialog.Footer><Button type="submit" disabled={busy}>Сохранить</Button></Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={disableOpen}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>Отключить бота?</AlertDialog.Title>
      <AlertDialog.Description>
        «{disableTarget?.name}» остановит публикации и команды. Активным подписчикам уйдёт
        уведомление.
      </AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>Отмена</AlertDialog.Cancel>
      <AlertDialog.Action
        onclick={() => {
          if (disableTarget !== null) {
            void update(disableTarget, { active: false });
          }
        }}
      >
        Отключить
      </AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>
