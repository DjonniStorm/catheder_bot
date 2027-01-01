<script lang="ts">
  import { Button } from "$lib/components/ui/button";

  let { onClose }: { onClose: () => void } = $props();
  let dialog: HTMLDialogElement;
  $effect(() => {
    dialog?.showModal();
  });
</script>

<dialog
  bind:this={dialog}
  class="help-dialog"
  aria-labelledby="connect-chat-help-title"
  onclose={onClose}
>
  <h2 id="connect-chat-help-title">Как подключить чат</h2>
  <ol>
    <li>Добавь бота в группу или канал Telegram.</li>
    <li>Выдай ему права на публикацию сообщений.</li>
    <li>Открой раздел «Telegram-чаты» и настрой подписку.</li>
  </ol>
  <Button onclick={() => dialog.close()}>Понятно</Button>
</dialog>
