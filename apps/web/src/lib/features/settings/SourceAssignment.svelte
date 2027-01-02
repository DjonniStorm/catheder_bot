<script lang="ts">
  import { onMount } from "svelte";

  import type { NewsSourceSummary } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import * as Card from "$lib/components/ui/card";
  import { Checkbox } from "$lib/components/ui/checkbox";
  import { currentBotId } from "$lib/navigation";

  import { Resource } from "../resource.svelte";

  const botId = currentBotId();
  const sources = new Resource<NewsSourceSummary[]>();
  const source = $derived(sources.data?.[0]);
  const assigned = $derived(source?.botIds.includes(botId) ?? false);
  let saving = $state(false);
  let message = $state("");

  const load = () => sources.load(() => panelApi.sources());
  onMount(() => {
    void load();
    return () => sources.dispose();
  });

  const toggle = async (department: boolean): Promise<void> => {
    saving = true;
    try {
      await panelApi.setDepartmentSource(botId, department).promise;
      await load();
      message = department ? "Источник подключён." : "Источник отключён.";
    } catch {
      message = "Не удалось изменить источник.";
    } finally {
      saving = false;
    }
  };
</script>

<Card.Root class="mt-4">
  <Card.Header>
    <Card.Title>Источники новостей</Card.Title>
    <Card.Description>Отсюда бот получает новые новости для рассылки.</Card.Description>
  </Card.Header>
  <Card.Content class="flex flex-col gap-2">
    {#if source}
      <label class="inline-flex items-center gap-2 text-sm">
        <Checkbox
          checked={assigned}
          disabled={saving}
          onCheckedChange={(checked) => void toggle(checked)}
        />
        {source.name}
      </label>
    {:else}
      <p class="text-sm text-muted-foreground">{sources.error || "Загружаем источники…"}</p>
    {/if}
    {#if message}<p role="status" class="text-sm">{message}</p>{/if}
  </Card.Content>
  <Card.Footer><a href="#sources" class="text-sm underline">Открыть источники</a></Card.Footer>
</Card.Root>
