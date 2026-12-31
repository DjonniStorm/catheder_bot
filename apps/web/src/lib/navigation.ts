export const pages = [
  { id: "overview", label: "Обзор" },
  { id: "queue", label: "Очередь публикаций" },
  { id: "chats", label: "Telegram-чаты" },
  { id: "users", label: "Пользователи" },
  { id: "events", label: "События Telegram" },
  { id: "settings", label: "Настройки Telegram" },
] as const;

export type Page = (typeof pages)[number]["id"];

export const currentPage = (): Page => {
  const id = window.location.hash.slice(1);
  return pages.find((page) => page.id === id)?.id ?? "overview";
};
