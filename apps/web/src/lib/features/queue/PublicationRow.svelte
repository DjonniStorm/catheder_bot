<script lang="ts">
  import { Ellipsis } from "@lucide/svelte";

  import { type QueueJob, announcementPartLabels } from "@catheder/shared";

  import { Badge } from "$lib/components/ui/badge";
  import { Button } from "$lib/components/ui/button";
  import { Checkbox } from "$lib/components/ui/checkbox";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
  import * as Table from "$lib/components/ui/table";

  import { type Publication, canRetryDelivery, deliveryLabels, groupChatJobs } from "./queue-table";

  let {
    publication,
    busy,
    onRetry,
    onCancel,
    onSend,
    checked,
    onToggle,
  }: {
    publication: Publication;
    busy: boolean;
    onRetry: (jobs: QueueJob[]) => void;
    onCancel: (id: number) => void;
    onSend: (job: QueueJob) => void;
    checked: boolean;
    onToggle: () => void;
  } = $props();

  let expanded = $state(false);
  const chats = $derived(groupChatJobs(publication.jobs));
  const announcement = $derived(publication.id < 0);
  const retryable = $derived(
    publication.jobs.filter(
      (job) => job.state === "failed" || (!announcement && job.state === "uncertain"),
    ),
  );
  const canCancel = $derived(publication.jobs.some(({ state }) => state === "pending"));
  const delivered = $derived(publication.jobs.filter(({ state }) => state === "sent").length);
  const problems = $derived(
    publication.jobs.filter(({ state }) => state === "failed" || state === "uncertain").length,
  );
</script>

<Table.Row>
  <Table.Cell class="font-medium">
    <Checkbox
      {checked}
      disabled={!publication.jobs.some(canRetryDelivery)}
      onCheckedChange={onToggle}
      aria-label={`Выбрать для повтора: ${publication.title}`}
    />
    <Button
      variant="ghost"
      class="h-auto justify-start whitespace-normal text-left"
      aria-expanded={expanded}
      onclick={() => {
        expanded = !expanded;
      }}
    >
      <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
      {publication.title}
    </Button>
    {#if announcement}<Badge variant="outline">Объявление</Badge>{/if}
  </Table.Cell>
  <Table.Cell>{chats.length}</Table.Cell>
  <Table.Cell>
    <div class="flex flex-wrap gap-2">
      {#if delivered > 0}<Badge variant="secondary">Доставлено · {delivered}</Badge>{/if}
      {#if problems > 0}<Badge variant="destructive">Проблемы · {problems}</Badge>{/if}
      {#if publication.jobs.length === 1}
        {#if delivered === 0 && problems === 0}<Badge variant="secondary">
            {deliveryLabels[publication.jobs[0].state]}
          </Badge>{/if}
      {:else}
        {#each Object.entries(deliveryLabels) as [state, label] (state)}
          {#if state !== "sent" && state !== "failed" && state !== "uncertain"}
            {#if publication.jobs.some((job) => job.state === state)}
              <Badge variant="secondary">
                {label} · {publication.jobs.filter((job) => job.state === state).length}
              </Badge>
            {/if}
          {/if}
        {/each}
      {/if}
    </div>
  </Table.Cell>
  <Table.Cell class="text-right">
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <Button
            {...props}
            variant="ghost"
            size="icon-sm"
            aria-label={`Действия: ${publication.title}`}
          >
            <Ellipsis />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        {#if !announcement}
          <DropdownMenu.Item disabled={busy} onSelect={() => onSend(publication.jobs[0])}>
            Отправить в чат…
          </DropdownMenu.Item>
        {/if}
        <DropdownMenu.Item
          disabled={busy || retryable.length === 0}
          onSelect={() => onRetry(retryable)}
        >
          Повторить проблемные
        </DropdownMenu.Item>
        <DropdownMenu.Item disabled={busy || !canCancel} onSelect={() => onCancel(publication.id)}>
          Отменить оставшиеся
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </Table.Cell>
</Table.Row>
{#if expanded}
  <Table.Row>
    <Table.Cell colspan={4} class="whitespace-normal">
      <div class="grid gap-2 py-2 pl-4">
        {#each chats as chat (chat.key)}
          <details class="rounded-md border border-border p-3">
            <summary class="cursor-pointer">
              <strong>{chat.recipient}</strong>
              <span class="ml-2 text-muted-foreground">
                {#if announcement}
                  Доставлено {chat.jobs.filter(({ state }) => state === "sent").length} из {chat
                    .jobs.length}
                {:else}
                  {deliveryLabels[chat.jobs[0].state]}
                {/if}
              </span>
            </summary>
            {#each chat.jobs as job (job.id)}
              <div
                class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"
              >
                <div>
                  <span>
                    {#if job.announcement}
                      {job.announcement.position}. {announcementPartLabels[job.announcement.kind]}
                      {job.announcement.fileCount > 1 ? ` (${job.announcement.fileCount})` : ""}
                    {:else}Сообщение{/if}
                    · {deliveryLabels[job.state]}
                  </span>
                  <p class="text-sm text-muted-foreground">
                    Попыток: {job.attempts}
                    {#if job.messageId !== null}
                      · ID сообщения: {job.messageId}{/if}
                    {#if job.retryAt > 0 && job.state === "pending"}
                      · Повтор {new Date(job.retryAt).toLocaleString("ru-RU", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    {/if}
                  </p>
                  {#if job.error}<p class="error-copy">{job.error}</p>{/if}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !canRetryDelivery(job)}
                  onclick={() => onRetry([job])}
                >
                  Повторить
                </Button>
              </div>
            {/each}
          </details>
        {/each}
      </div>
    </Table.Cell>
  </Table.Row>
{/if}
