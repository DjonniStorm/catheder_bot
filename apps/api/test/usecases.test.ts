import { describe, expect, test } from "bun:test";

import { defaultNewsFilters } from "../src/filters";
import { Store } from "../src/store";
import { TelegramUpdateService } from "../src/telegram/updates";

const update = {
  update_id: 1001,
  my_chat_member: {
    chat: { id: -10, type: "supergroup", title: "Кафедра" },
    from: { id: 7, username: "admin", first_name: "Админ", language_code: "ru" },
    new_chat_member: { status: "administrator", can_send_messages: true },
  },
};

describe("Telegram chat use cases", () => {
  test("holds automatic retries after pause and honors global blocks before sending", () => {
    const primary = new Store(":memory:");
    const store = new Store(":memory:");
    try {
      store.useGlobalBlocks(() => primary.blockedChats(true));
      new TelegramUpdateService(store).handle(update);
      store.saveChatFilters("-10", true, defaultNewsFilters);
      const news = {
        id: 1,
        url: "https://example.test/1",
        title: "Тема",
        text: "Текст",
        publishedAt: null,
      };
      store.receive(news);
      expect(store.claim(Date.now(), null)?.chatId).toBe("-10");
      store.saveChatFilters("-10", false, defaultNewsFilters);
      store.saveChatFilters("-10", true, defaultNewsFilters);
      store.finishChatDelivery(1, "-10", {
        state: "pending",
        retryAt: 0,
        messageId: null,
        error: "HTTP 429",
      });
      expect(store.claim(Date.now(), null)).toBeNull();
      expect(store.retryDeliveries([{ id: 1, chatId: "-10" }])).toBe(1);
      primary.setChatBlock("-10", true, true);
      expect(store.claim(Date.now(), null)).toBeNull();
      expect(store.queueForChat(1, "-10")).toBe("invalid-chat");
      store.setChatBlock("-10", false, true);
      expect(store.chatBlock("-10")).toBe("global");
      primary.setChatBlock("-10", true, false);
      expect(store.chatBlock("-10")).toBe("bot");
      store.setChatBlock("-10", false, false);
      expect(store.claim(Date.now(), null)?.chatId).toBe("-10");
    } finally {
      store.close();
      primary.close();
    }
  });
  test("queues an existing news item for a writable chat once without a subscription", () => {
    const store = new Store(":memory:");
    try {
      const service = new TelegramUpdateService(store);
      service.handle(update);
      store.receive({
        id: 1,
        title: "Старая новость",
        text: "Текст",
        publishedAt: null,
        url: "https://example.test/1",
      });
      expect(store.queueForChat(2, "-10")).toBe("missing-news");
      expect(store.queueForChat(1, "-42")).toBe("invalid-chat");
      expect(store.queueForChat(1, "-10")).toBe("queued");
      expect(store.queueForChat(1, "-10")).toBe("exists");
      expect(store.list().find((job) => job.chatId === "-10")).toMatchObject({
        id: 1,
        chatTitle: "Кафедра",
        state: "pending",
        attempts: 0,
      });
      expect(store.claim(Date.now())?.chatId).toBe("-10");
    } finally {
      store.close();
    }
  });
  test("requires confirmation to retry deliveries that might already be visible", () => {
    const store = new Store(":memory:");
    for (const id of [1, 2, 3]) {
      store.receive({
        id,
        url: `https://example.test/${String(id)}`,
        title: "Новость",
        text: "Текст",
        publishedAt: null,
      });
    }
    for (const state of ["failed", "uncertain", "sent"] as const) {
      const job = store.claim(Date.now());
      if (job === null) {
        throw new Error("Нет задачи");
      }
      store.finish(job.id, { state, retryAt: 0, messageId: null, error: state });
    }
    expect(store.retryDeliveries(null)).toBe(1);
    expect(store.retryDeliveries([{ id: 2, chatId: null }])).toBe(0);
    expect(store.retryDeliveries([{ id: 2, chatId: null }], true)).toBe(1);
    expect(store.retryDeliveries([{ id: 3, chatId: null }])).toBe(0);
    expect(store.retryDeliveries([{ id: 3, chatId: null }], true)).toBe(1);
    expect(
      store.retryDeliveries([
        { id: 1, chatId: null },
        { id: 1, chatId: null },
      ]),
    ).toBe(1);
    store.close();
  });
  test("registers chat, user and update idempotently", () => {
    const store = new Store(":memory:");
    const service = new TelegramUpdateService(store);

    expect(service.handle(update)).toBe(true);
    expect(service.handle(update)).toBe(false);
    const chats = store.listChats();
    expect(chats).toHaveLength(1);
    expect(chats[0]?.id).toBe("-10");
    expect(chats[0]?.type).toBe("supergroup");
    expect(chats[0]?.enabled).toBe(false);
    const users = store.listUsers();
    expect(users).toHaveLength(1);
    expect(users[0]?.id).toBe("7");
    expect(users[0]?.username).toBe("admin");
    expect(store.listTelegramEvents()).toHaveLength(1);
    store.close();
  });

  test("creates delivery only for an enabled chat subscription", () => {
    const store = new Store(":memory:");
    const service = new TelegramUpdateService(store);
    service.handle(update);
    store.saveChatFilters("-10", true, {
      categories: [],
      includeKeywords: ["экзамен"],
      excludeKeywords: [],
      sources: [],
      minImportance: "any",
    });

    store.receive({
      id: 1,
      url: "https://example.test/news/1",
      title: "Расписание экзаменов",
      text: "Опубликовано новое расписание",
      publishedAt: null,
    });
    const job = store.claim(Date.now());
    expect(job?.chatId).toBe("-10");
    store.close();
  });
});
