<script lang="ts">
  import { onMount } from "svelte";

  import type { TelegramSettings } from "@catheder/shared";

  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import PageHeading from "$lib/components/layout/PageHeading.svelte";
  import { Badge } from "$lib/components/ui/badge";
  import { Button } from "$lib/components/ui/button";
  import { Input } from "$lib/components/ui/input";

  import { Resource } from "../resource.svelte";
  import SourceAssignment from "./SourceAssignment.svelte";

  const settings = new Resource<TelegramSettings>();
  let token = $state("");
  let chatId = $state("");
  let enabled = $state(false);
  let richNews = $state(false);
  let clearToken = $state(false);
  let saving = $state(false);
  let testing = $state(false);
  let message = $state("");
  const load = async () => {
    await settings.load(() => panelApi.settings());
    if (settings.data) {
      chatId = settings.data.chatId;
      enabled = settings.data.enabled;
      richNews = settings.data.richNews;
    }
  };
  onMount(() => {
    void load();
    return () => settings.dispose();
  });
  const save = async () => {
    saving = true;
    message = "";
    try {
      settings.data = await panelApi.saveSettings({
        chatId: chatId.trim(),
        enabled,
        richNews,
        ...(token.trim() ? { token: token.trim() } : {}),
        clearToken,
      }).promise;
      token = "";
      clearToken = false;
      message = "Настройки сохранены";
    } catch {
      message = "Не удалось сохранить настройки. Проверь получателя и попробуй снова.";
    } finally {
      saving = false;
    }
  };
  const test = async () => {
    testing = true;
    message = "";
    try {
      await panelApi.testTelegram().promise;
      message = "Тест отправлен сохранённому получателю";
    } catch {
      message = "Не удалось отправить тест. Сначала сохрани токен и получателя.";
    } finally {
      testing = false;
    }
  };
</script>

<PageHeading
  title="Настройки Telegram"
  description="Укажите получателя и токен. Проверка отправит сообщение сохранённому получателю."
>
  {#snippet actions()}
    <Button class="h-11" type="submit" form="telegram-settings" disabled={saving}>
      {saving ? "Сохраняю…" : "Сохранить настройки"}
    </Button>
  {/snippet}
</PageHeading>
<SourceAssignment />
{#if settings.loading && settings.data === null}
  <LoadState
    loading={true}
    error=""
    onRetry={() => {
      void load();
    }}
  />
{:else if settings.error && settings.data === null}
  <LoadState
    loading={false}
    error={settings.error}
    onRetry={() => {
      void load();
    }}
  />
{:else if settings.data}
  <form
    id="telegram-settings"
    class="settings-form"
    onsubmit={(event) => {
      event.preventDefault();
      void save();
    }}
  >
    <div class="settings-fields">
      <label>Получатель<Input bind:value={chatId} placeholder="@channel или chat ID" /></label>
      <label>
        Новый токен<Input
          type="password"
          autocomplete="new-password"
          bind:value={token}
          placeholder="Вставь токен для замены"
        />
      </label>
    </div>
    <div class="settings-controls">
      <div class="setting-control">
        <span>Автопубликация</span><label class="switch-label">
          <input type="checkbox" bind:checked={enabled} /><span>
            {enabled ? "Включена" : "Выключена"}
          </span>
        </label>
      </div>
      <div class="setting-control">
        <span>Формат публикаций</span>
        <label class="switch-label">
          <input type="checkbox" bind:checked={richNews} />
          <span>{richNews ? "Расширенный" : "Обычный"}</span>
        </label>
      </div>
      <div class="setting-control">
        <span>Удалить токен</span>
        <div class="token-state">
          <Badge variant={settings.data.hasToken && !clearToken ? "secondary" : "outline"}>
            {clearToken
              ? "Будет удалён после сохранения"
              : settings.data.hasToken
                ? "Токен задан"
                : "Не задан"}
          </Badge><Button
            type="button"
            variant="outline"
            disabled={!settings.data.hasToken}
            onclick={() => {
              clearToken = !clearToken;
            }}
          >
            Удалить токен
          </Button>
        </div>
      </div>
    </div>
    <div class="test-action">
      <span>Отправить тест</span><Button
        type="button"
        variant="outline"
        class="h-11"
        disabled={testing || !settings.data.hasToken || !settings.data.chatId}
        onclick={test}
      >
        {testing ? "Отправляю…" : "Отправить тест"}
      </Button>
    </div>
    {#if message}<p class="form-feedback" role="status">{message}</p>{/if}
  </form>
{/if}
