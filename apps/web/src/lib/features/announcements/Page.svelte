<script lang="ts">
  import { onMount, untrack } from "svelte";

  import {
    type AttachmentKind,
    type PanelBot,
    type TelegramChat,
    announcementLimits,
    announcementPartLabels,
    isPublicationTarget,
    planAnnouncement,
    validateAnnouncement,
  } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as Dialog from "$lib/components/ui/dialog";
  import { Input } from "$lib/components/ui/input";
  import * as Select from "$lib/components/ui/select";
  import { Textarea } from "$lib/components/ui/textarea";
  import { selectBot } from "$lib/navigation";

  import { Resource } from "../resource.svelte";
  import Recipients from "./Recipients.svelte";

  interface Attachment {
    id: string;
    kind: AttachmentKind;
    file: File;
    preview: string;
  }

  let { bots, selectedBotId }: { bots: PanelBot[]; selectedBotId: string } = $props();
  const chats = new Resource<TelegramChat[]>();
  let botId = $state(untrack(() => selectedBotId));
  let recipients = $state<string[]>([]);
  let attachments = $state<Attachment[]>([]);
  let text = $state("");
  let requestId = $state(crypto.randomUUID());
  let pickerOpen = $state(false);
  let previewOpen = $state(false);
  let sending = $state(false);
  let error = $state("");
  let photoPicker = $state<HTMLInputElement | null>(null);
  let filePicker = $state<HTMLInputElement | null>(null);
  const candidates = $derived(
    bots.filter(
      ({ active, hidden, hasToken, id }) => active && hasToken && (!hidden || id === botId),
    ),
  );
  const currentBot = $derived(candidates.find(({ id }) => id === botId));
  const available = $derived((chats.data ?? []).filter(isPublicationTarget));
  const chosen = $derived(available.filter(({ id }) => recipients.includes(id)));
  const files = $derived(
    attachments.map(({ file, kind }) => ({ kind, name: file.name, size: file.size })),
  );
  const parts = $derived(planAnnouncement(text, files));
  const albums = $derived(parts.filter((part) => part.files.length > 1).length);

  $effect(() => {
    const id = currentBot?.id;
    if (id !== undefined) {
      void chats.load(() => panelApi.chats(id));
    }
  });

  onMount(() => () => {
    chats.dispose();
    for (const { preview } of attachments) {
      URL.revokeObjectURL(preview);
    }
  });

  const edited = (): void => {
    requestId = crypto.randomUUID();
    error = "";
  };

  const chooseBot = (value: string): void => {
    if (value !== "" && value !== botId) {
      botId = value;
      chats.data = null;
      recipients = [];
      edited();
    }
  };

  const toggleRecipient = (id: string): void => {
    recipients = recipients.includes(id)
      ? recipients.filter((item) => item !== id)
      : [...recipients, id];
    edited();
  };

  const addFiles = (
    event: Event & { currentTarget: HTMLInputElement },
    kind: AttachmentKind,
  ): void => {
    const added = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    const problem = validateAnnouncement(text, [
      ...files,
      ...added.map((file) => ({ kind, name: file.name, size: file.size })),
    ]);
    if (problem !== null) {
      error = problem;
      return;
    }
    attachments = [
      ...attachments,
      ...added.map((file) => ({
        id: crypto.randomUUID(),
        kind,
        file,
        preview: kind === "photo" ? URL.createObjectURL(file) : "",
      })),
    ];
    edited();
  };

  const removeFile = (entry: Attachment): void => {
    attachments = attachments.filter(({ id }) => id !== entry.id);
    URL.revokeObjectURL(entry.preview);
    edited();
  };

  const openPreview = (): void => {
    error =
      currentBot === undefined || chosen.length === 0
        ? "Выберите бота и хотя бы один подключённый чат."
        : (validateAnnouncement(text, files) ?? "");
    previewOpen = error === "";
  };

  const publish = async (): Promise<void> => {
    sending = true;
    error = "";
    try {
      await panelApi.createAnnouncement(botId, {
        requestId,
        title: text.trim().split("\n")[0].slice(0, 160).trim() || "Объявление с вложениями",
        text,
        recipients,
        kinds: attachments.map(({ kind }) => kind),
        files: attachments.map(({ file }) => file),
      }).promise;
      selectBot(botId, "queue");
    } catch {
      error =
        "Не удалось подтвердить постановку в очередь. Проверьте доступность чатов или повторите попытку.";
    } finally {
      sending = false;
    }
  };
</script>

<PageHeading
  title="Новое объявление"
  parent={{ label: "Очередь", href: "#queue" }}
  description="После подтверждения объявление сразу попадёт в очередь."
/>

<Card.Root class="max-w-3xl">
  <Card.Content class="grid gap-4 pt-4">
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="grid gap-2">
        <label for="announcement-bot">Бот</label>
        <Select.Root
          type="single"
          value={currentBot?.id ?? ""}
          onValueChange={chooseBot}
          disabled={sending}
        >
          <Select.Trigger id="announcement-bot" class="w-full">
            {currentBot?.name ?? "Выбрать бота"}
          </Select.Trigger>
          <Select.Content>
            {#each candidates as bot (bot.id)}<Select.Item value={bot.id}>
                {bot.name}
              </Select.Item>{/each}
          </Select.Content>
        </Select.Root>
      </div>
      <div class="grid gap-2">
        <label for="announcement-recipients">Получатели</label>
        <Button
          id="announcement-recipients"
          class="justify-start"
          variant="outline"
          disabled={sending || currentBot === undefined || chats.loading}
          onclick={() => {
            pickerOpen = true;
          }}
        >
          {chosen.length > 0 ? `Выбрано чатов: ${chosen.length}` : "Выбрать чаты"}
        </Button>
        {#if chosen.length > 0}<p class="text-sm break-words text-muted-foreground">
            {chosen
              .map(({ title, username }) => title ?? username ?? "Чат без названия")
              .join(", ")}
          </p>{/if}
        {#if chats.error}<p class="error-copy" role="alert">{chats.error}</p>{/if}
      </div>
    </div>
    <label class="grid gap-2">
      Сообщение
      <Textarea
        class="min-h-36"
        maxlength={announcementLimits.text}
        disabled={sending}
        bind:value={text}
        oninput={edited}
      />
    </label>
    <section class="grid gap-2">
      <h2 class="font-medium">Вложения</h2>
      <div class="grid gap-3 sm:grid-cols-2">
        <div class="grid gap-1 text-sm">
          <Input
            bind:ref={photoPicker}
            hidden
            type="file"
            accept="image/jpeg,image/png"
            multiple
            disabled={sending}
            onchange={(event) => addFiles(event, "photo")}
          />
          <Button
            variant="outline"
            type="button"
            disabled={sending}
            onclick={() => photoPicker?.click()}
          >
            Добавить фото
          </Button>
          <span class="text-muted-foreground">JPEG или PNG</span>
        </div>
        <div class="grid content-start gap-1 text-sm">
          <Input
            bind:ref={filePicker}
            hidden
            type="file"
            multiple
            disabled={sending}
            onchange={(event) => addFiles(event, "document")}
          />
          <Button
            variant="outline"
            type="button"
            disabled={sending}
            onclick={() => filePicker?.click()}
          >
            Прикрепить файлы
          </Button>
        </div>
      </div>
      {#if attachments.length > 0}
        <ul class="grid gap-2">
          {#each attachments as item (item.id)}
            <li
              class="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-1 text-sm"
            >
              <span class="truncate">{item.file.name}</span>
              <Button variant="ghost" size="sm" disabled={sending} onclick={() => removeFile(item)}>
                Удалить
              </Button>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
    {#if error && !previewOpen}<p class="error-copy" role="alert">{error}</p>{/if}
    <div class="flex justify-end gap-2">
      <Button variant="outline" href="#queue">Отмена</Button>
      <Button onclick={openPreview}>Предпросмотр</Button>
    </div>
  </Card.Content>
</Card.Root>

<Recipients
  bind:open={pickerOpen}
  chats={available}
  selected={recipients}
  onToggle={toggleRecipient}
  limit={announcementLimits.chats}
/>

<Dialog.Root
  open={previewOpen}
  onOpenChange={(open) => {
    if (!sending) {
      previewOpen = open;
    }
  }}
>
  <Dialog.Content class="max-h-[90vh] overflow-y-auto sm:max-w-2xl" showCloseButton={!sending}>
    <Dialog.Header>
      <Dialog.Title>Предпросмотр</Dialog.Title>
      <Dialog.Description>
        Бот «{currentBot?.name}» · чатов: {chosen.length} · отправок на чат: {parts.length}, из них
        альбомов: {albums}
      </Dialog.Description>
    </Dialog.Header>
    <ol class="grid gap-3">
      {#each parts as part, index (index)}
        <li class="grid gap-2 rounded-md border border-border p-3">
          <strong>
            {index + 1}. {announcementPartLabels[part.kind]}{part.files.length > 1
              ? ` · ${part.files.length}`
              : ""}
          </strong>
          {#if part.text}<p class="whitespace-pre-wrap break-words">{part.text}</p>{/if}
          {#if part.files.length > 0}
            <ul class="flex flex-wrap gap-2">
              {#each part.files as fileIndex (fileIndex)}
                {const item = $derived(attachments[fileIndex])}
                <li class="text-sm">
                  {#if item.preview}<img
                      class="h-20 w-24 rounded-sm object-cover"
                      src={item.preview}
                      alt={item.file.name}
                    />
                  {:else}<span class="break-all">{item.file.name}</span>{/if}
                </li>
              {/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ol>
    {#if error}<p class="error-copy" role="alert">{error}</p>{/if}
    <Dialog.Footer>
      <Button
        variant="outline"
        disabled={sending}
        onclick={() => {
          previewOpen = false;
        }}
      >
        Вернуться
      </Button>
      <Button
        disabled={sending}
        onclick={() => {
          void publish();
        }}
      >
        {sending ? "Ставим в очередь…" : "Поставить в очередь"}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
