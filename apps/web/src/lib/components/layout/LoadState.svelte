<script lang="ts">
  import { Button } from "$lib/components/ui/button";

  let {
    loading,
    error,
    empty = false,
    onRetry,
  }: { loading: boolean; error: string; empty?: boolean; onRetry: () => void } = $props();
</script>

{#if error}
  <div class="state-message" role="alert">
    <p>{error}</p>
    <Button variant="outline" onclick={onRetry}>Повторить</Button>
  </div>
{:else if loading}
  <div class="state-message" role="status">Загрузка…</div>
{:else if empty}
  <div class="state-message">Пока ничего нет</div>
{/if}
