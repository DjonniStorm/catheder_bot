import { describe, expect, test } from "bun:test";

import { Store } from "../src/store";
import { TelegramUpdateService } from "../src/telegram-update";

const update = {
  update_id: 1001,
  my_chat_member: {
    chat: { id: -10, type: "supergroup", title: "Кафедра" },
    from: { id: 7, username: "admin", first_name: "Админ", language_code: "ru" },
    new_chat_member: { status: "administrator", can_send_messages: true },
  },
};

describe("Telegram chat use cases", () => {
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
