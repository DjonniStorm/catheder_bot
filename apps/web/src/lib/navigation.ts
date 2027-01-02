export const pages = [
  { id: "overview", label: "Обзор" },
  { id: "queue", label: "Очередь публикаций" },
  { id: "chats", label: "Telegram-чаты" },
  { id: "users", label: "Пользователи" },
  { id: "events", label: "События Telegram" },
  { id: "settings", label: "Настройки Telegram" },
  { id: "bots", label: "Боты" },
  { id: "sources", label: "Источники" },
  { id: "news", label: "Новости" },
  { id: "admins", label: "Подключение админов" },
  { id: "announcement", label: "Новое объявление" },
] as const;

export type Page = (typeof pages)[number]["id"];

export const currentPage = (): Page => {
  const [id] = window.location.hash.slice(1).split("?", 1);
  return pages.find((page) => page.id === id)?.id ?? "overview";
};

const botKey = "catheder-panel-bot";

export const currentBotId = (): string =>
  new URLSearchParams(window.location.hash.split("?")[1]).get("bot") ??
  localStorage.getItem(botKey) ??
  "default";

export const selectBot = (id: string, page = currentPage()): void => {
  localStorage.setItem(botKey, id);
  window.location.hash = `#${page}?${new URLSearchParams({ bot: id }).toString()}`;
};
