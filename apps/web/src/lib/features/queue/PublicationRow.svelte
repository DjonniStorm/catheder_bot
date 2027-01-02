<script lang="ts">
  import { Ellipsis } from "@lucide/svelte";

  import type { QueueJob } from "@catheder/shared";

  import { Badge } from "$lib/components/ui/badge";
  import { Button } from "$lib/components/ui/button";
  import { Checkbox } from "$lib/components/ui/checkbox";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu";
  import * as Table from "$lib/components/ui/table";

  import { type Publication, deliveryLabels, queueRecipient } from "./queue-table";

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
  const retryable = $derived(
    publication.jobs.filter(({ state }) => state === "failed" || state === "uncertain"),
  );
  const canCancel = $derived(publication.jobs.some(({ state }) => state === "pending"));
  const delivered = $derived(publication.jobs.filter(({ state }) => state === "sent").length);
  const problems = $derived(retryable.length);
</script>

<Table.Row>
  <Table.Cell class="font-medium">
    <Checkbox {checked} onCheckedChange={onToggle} aria-label="Выбрать публикацию для повтора" />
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
  </Table.Cell>
  <Table.Cell>{publication.jobs.length}</Table.Cell>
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
          <Button {...props} variant="ghost" size="icon-sm" aria-label="Действия с публикацией">
            <Ellipsis />
          </Button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item disabled={busy} onSelect={() => onSend(publication.jobs[0])}>
          Отправить в чат…
        </DropdownMenu.Item>
        <DropdownMenu.Item disabled={busy || problems === 0} onSelect={() => onRetry(retryable)}>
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
        {#each publication.jobs as job (job.chatId)}
          <details class="rounded-md border border-border p-3">
            <summary class="cursor-pointer">
              <strong>{queueRecipient(job)}</strong>
              <span class="ml-2 text-muted-foreground">{deliveryLabels[job.state]}</span>
            </summary>
            <div
              class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3"
            >
              <div>
                <span>Сообщение · {deliveryLabels[job.state]}</span>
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
                disabled={busy || job.state === "sending"}
                onclick={() => onRetry([job])}
              >
                Повторить
              </Button>
            </div>
          </details>
        {/each}
      </div>
    </Table.Cell>
  </Table.Row>
{/if}
