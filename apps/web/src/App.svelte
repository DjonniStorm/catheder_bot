<script lang="ts">
  import { onMount } from "svelte";

  import type { PanelBot } from "@catheder/shared";

  import { panelSessionExpired } from "$lib/api/client";
  import { panelApi } from "$lib/api/panel";
  import LoadState from "$lib/components/layout/LoadState.svelte";
  import Topbar from "$lib/components/layout/Topbar.svelte";
  import Admins from "$lib/features/admins/Page.svelte";
  import Announcement from "$lib/features/announcements/Page.svelte";
  import Login from "$lib/features/auth/Login.svelte";
  import Bots from "$lib/features/bots/Page.svelte";
  import Chats from "$lib/features/chats/Page.svelte";
  import Events from "$lib/features/events/Page.svelte";
  import News from "$lib/features/news/Page.svelte";
  import Overview from "$lib/features/overview/Page.svelte";
  import Queue from "$lib/features/queue/Page.svelte";
  import { Resource } from "$lib/features/resource.svelte";
  import Settings from "$lib/features/settings/Page.svelte";
  import Sources from "$lib/features/sources/Page.svelte";
  import Users from "$lib/features/users/Page.svelte";
  import { currentBotId, currentPage, pages, selectBot } from "$lib/navigation";

  let page = $state(currentPage());
  let botId = $state(currentBotId());
  const bots = new Resource<PanelBot[]>();
  let authenticated = $state(false);
  let checkingSession = $state(true);
  let sessionError = $state("");
  let signingOut = $state(false);
  const themeKey = "catheder-panel-theme";
  const savedTheme = localStorage.getItem(themeKey);
  let dark = $state(
    savedTheme === "dark" ||
      (savedTheme === null && window.matchMedia("(prefers-color-scheme: dark)").matches),
  );
  const title = $derived(
    authenticated
      ? (pages.find((item) => item.id === page)?.label ?? "Обзор")
      : "Вход администратора",
  );

  const loadBots = async (): Promise<void> => {
    await bots.load(() => panelApi.bots());
    const fallback = bots.data?.[0];
    if (fallback !== undefined && !bots.data?.some((bot) => bot.id === currentBotId())) {
      selectBot(fallback.id);
    }
  };

  $effect(() => {
    if (authenticated) {
      void loadBots();
      return () => bots.dispose();
    }
  });

  const checkSession = async (): Promise<void> => {
    checkingSession = true;
    sessionError = "";
    try {
      authenticated = (await panelApi.session().promise).authenticated;
    } catch {
      sessionError = "Не удалось проверить сессию.";
    } finally {
      checkingSession = false;
    }
  };

  const signOut = async (): Promise<void> => {
    signingOut = true;
    sessionError = "";
    try {
      await panelApi.logout().promise;
      authenticated = false;
    } catch {
      sessionError = "Не удалось выйти. Попробуй ещё раз.";
    } finally {
      signingOut = false;
    }
  };

  onMount(() => {
    const expire = () => {
      authenticated = false;
    };
    window.addEventListener(panelSessionExpired, expire);
    void checkSession();
    return () => window.removeEventListener(panelSessionExpired, expire);
  });

  const toggleTheme = () => {
    dark = !dark;
    localStorage.setItem(themeKey, dark ? "dark" : "light");
  };

  onMount(() => {
    if (savedTheme !== null) {
      return;
    }
    const preference = window.matchMedia("(prefers-color-scheme: dark)");
    const updatePreference = (event: MediaQueryListEvent) => {
      dark = event.matches;
    };
    preference.addEventListener("change", updatePreference);
    return () => preference.removeEventListener("change", updatePreference);
  });

  $effect(() => {
    document.documentElement.classList.toggle("dark", dark);
  });
</script>

<svelte:window
  onhashchange={() => {
    page = currentPage();
    botId = currentBotId();
  }}
/>
<svelte:head><title>{title} · Новости кафедры</title></svelte:head>
<div class="panel-shell">
  <div class="panel-main">
    <Topbar
      {title}
      {dark}
      onToggleTheme={toggleTheme}
      onLogout={authenticated && !signingOut ? () => void signOut() : undefined}
      bots={authenticated ? (bots.data ?? []) : undefined}
      {botId}
      onSelectBot={(id) => selectBot(id)}
    />
    <main
      class={page === "overview" ? "panel-content overview-content" : "panel-content inner-content"}
    >
      {#if checkingSession || (!authenticated && sessionError)}
        <LoadState
          loading={checkingSession}
          error={sessionError}
          onRetry={() => void checkSession()}
        />
      {:else if !authenticated}
        <Login
          onLogin={() => {
            authenticated = true;
          }}
        />
      {:else}
        {#if sessionError}<p class="error-copy" role="alert">{sessionError}</p>{/if}
        {#key `${page}:${botId}`}
          {#if page === "overview"}<Overview />
          {:else if page === "queue"}<Queue />
          {:else if page === "chats"}<Chats />
          {:else if page === "users"}<Users />
          {:else if page === "events"}<Events />
          {:else if page === "sources"}<Sources bots={bots.data ?? []} />
          {:else if page === "news"}<News />
          {:else if page === "admins"}<Admins />
          {:else if page === "announcement"}<Announcement
              bots={bots.data ?? []}
              selectedBotId={botId}
            />
          {:else if page === "bots"}
            <Bots
              bots={bots.data ?? []}
              loading={bots.loading}
              error={bots.error}
              onRefresh={loadBots}
            />
          {:else}<Settings />{/if}
        {/key}
      {/if}
    </main>
  </div>
</div>
