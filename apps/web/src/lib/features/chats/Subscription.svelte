<script lang="ts">
  import { untrack } from "svelte";

  import type { NewsFilters, TelegramChat } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import { Button } from "$lib/components/ui/button";
  import { Input } from "$lib/components/ui/input";

  let {
    chat,
    onClose,
    onSave,
  }: {
    chat: TelegramChat;
    onClose: () => void;
    onSave: (enabled: boolean, filters: NewsFilters) => void;
  } = $props();
  let dialog: HTMLDialogElement;
  const initial = untrack(() => chat);
  let enabled = $state(initial.enabled);
  let include = $state(initial.filters.includeKeywords.join(", "));
  let exclude = $state(initial.filters.excludeKeywords.join(", "));
  let sources = $state(initial.filters.sources.join(", "));
  let importance = $state(initial.filters.minImportance);
  let busy = $state(false);
  let error = $state("");
  $effect(() => {
    dialog?.showModal();
  });
  const split = (value: string) =>
    value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
  const save = async () => {
    busy = true;
    error = "";
    const filters = {
      ...chat.filters,
      includeKeywords: split(include),
      excludeKeywords: split(exclude),
      sources: split(sources),
      minImportance: importance,
    };
    try {
      await panelApi.subscription(chat.id, enabled, filters).promise;
      onSave(enabled, filters);
    } catch {
      error = "Не удалось сохранить подписку";
    } finally {
      busy = false;
    }
  };
</script>

<dialog bind:this={dialog} class="help-dialog" onclose={onClose}>
  <h2>Подписка чата · {chat.title ?? chat.id}</h2>
  <p class="muted">Выберите, какие новости отправлять в этот чат.</p>
  <form
    onsubmit={(event) => {
      event.preventDefault();
      void save();
    }}
    class="form-stack"
  >
    <label><input type="checkbox" bind:checked={enabled} /> Автопубликация</label>
    <label>Хотя бы одно из слов<Input bind:value={include} placeholder="Через запятую" /></label>
    <label>
      Пропускать новости с этими словами<Input bind:value={exclude} placeholder="Через запятую" />
    </label>
    <label>Источники<Input bind:value={sources} placeholder="Фрагменты URL через запятую" /></label>
    <label>
      Категории (пока не применяются)<Input
        disabled
        placeholder="Фильтр категорий ещё не поддерживается"
      />
    </label>
    <label>
      Важность (пока не применяются)<select bind:value={importance} disabled>
        <option value="any">Любая</option><option value="important">Важные</option><option
          value="critical"
        >
          Критические
        </option>
      </select>
    </label>
    {#if error}<p role="alert">{error}</p>{/if}
    <div class="form-actions">
      <Button type="submit" disabled={busy}>Сохранить</Button><Button
        variant="outline"
        onclick={onClose}
      >
        Отмена
      </Button>
    </div>
  </form>
</dialog>
