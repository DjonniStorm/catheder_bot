<script lang="ts">
  import { onMount } from "svelte";

  import Topbar from "$lib/components/layout/Topbar.svelte";
  import Chats from "$lib/features/chats/Page.svelte";
  import Events from "$lib/features/events/Page.svelte";
  import Overview from "$lib/features/overview/Page.svelte";
  import Queue from "$lib/features/queue/Page.svelte";
  import Settings from "$lib/features/settings/Page.svelte";
  import Users from "$lib/features/users/Page.svelte";
  import { currentPage, pages } from "$lib/navigation";

  let page = $state(currentPage());
  const themeKey = "catheder-panel-theme";
  const savedTheme = localStorage.getItem(themeKey);
  let dark = $state(
    savedTheme === "dark" ||
      (savedTheme === null && window.matchMedia("(prefers-color-scheme: dark)").matches),
  );
  const title = $derived(pages.find((item) => item.id === page)?.label ?? "Обзор");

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
  }}
/>
<svelte:head><title>{title} · Новости кафедры</title></svelte:head>
<div class="panel-shell">
  <div class="panel-main">
    <Topbar {title} {dark} onToggleTheme={toggleTheme} />
    <main
      class={page === "overview" ? "panel-content overview-content" : "panel-content inner-content"}
    >
      {#key page}
        {#if page === "overview"}<Overview />
        {:else if page === "queue"}<Queue />
        {:else if page === "chats"}<Chats />
        {:else if page === "users"}<Users />
        {:else if page === "events"}<Events />
        {:else}<Settings />{/if}
      {/key}
    </main>
  </div>
</div>
