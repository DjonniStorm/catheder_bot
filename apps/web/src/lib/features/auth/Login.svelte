<script lang="ts">
  import { match } from "ts-pattern";

  import { panelApi } from "$lib/api/panel";
  import { HttpError } from "$lib/api/requests";
  import * as Breadcrumb from "$lib/components/ui/breadcrumb";
  import { Button } from "$lib/components/ui/button";
  import * as Card from "$lib/components/ui/card";
  import * as Field from "$lib/components/ui/field";
  import { Input } from "$lib/components/ui/input";
  import { Spinner } from "$lib/components/ui/spinner";

  let { onLogin }: { onLogin: () => void } = $props();
  let password = $state("");
  let busy = $state(false);
  let error = $state("");
  const passwordId = $props.id();

  const login = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    busy = true;
    error = "";
    try {
      await panelApi.login(password).promise;
      password = "";
      onLogin();
    } catch (failure) {
      error = match(failure instanceof HttpError ? failure.status : null)
        .with(401, () => "Неверный пароль.")
        .with(429, () => "Слишком много попыток. Попробуй через минуту.")
        .otherwise(() => "Не удалось войти. Проверь доступность панели.");
    } finally {
      busy = false;
    }
  };
</script>

<Breadcrumb.Root class="page-breadcrumb">
  <Breadcrumb.List>
    <Breadcrumb.Item><Breadcrumb.Page>Вход администратора</Breadcrumb.Page></Breadcrumb.Item>
  </Breadcrumb.List>
</Breadcrumb.Root>

<Card.Root class="mx-auto mt-12 w-full max-w-sm">
  <Card.Content>
    <form class="flex flex-col gap-4" onsubmit={login}>
      <Field.Field data-invalid={error !== ""}>
        <Field.Label for={passwordId}>Общий пароль</Field.Label>
        <Input
          id={passwordId}
          type="password"
          autocomplete="current-password"
          maxlength={256}
          required
          bind:value={password}
          aria-invalid={error !== ""}
          disabled={busy}
        />
        {#if error}<Field.Error>{error}</Field.Error>{/if}
      </Field.Field>
      <Button type="submit" disabled={busy}>
        {#if busy}<Spinner data-icon="inline-start" />{/if}
        Войти
      </Button>
    </form>
  </Card.Content>
</Card.Root>
