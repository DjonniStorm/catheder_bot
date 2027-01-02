import { expect, test } from "bun:test";

import { Store } from "../src/store";
import { TelegramBot } from "../src/telegram/bot";

test("enforces live chat roles and requires explicit personal opt-in", async () => {
  const store = new Store(":memory:");
  try {
    store.saveSettings({ token: "test", chatId: "", enabled: false });
    const calls: string[] = [];
    const bot = new TelegramBot(store, (url, init) => {
      const body = typeof init.body === "string" ? init.body : "";
      calls.push(body);
      const result = url.endsWith("/getChatMember")
        ? body.includes('"user_id":7')
          ? { status: "administrator", can_change_info: true }
          : { status: "member" }
        : { username: "test_bot" };
      return Promise.resolve(Response.json({ ok: true, result }));
    });
    const chat = { id: -10, type: "supergroup", title: "Тесты" };
    const owner = { id: 7 };
    const participant = { id: 8 };
    await bot.handle({
      update_id: 1,
      my_chat_member: { chat, from: owner, new_chat_member: { status: "administrator" } },
    });
    expect(calls.at(-1)).toContain("Включить рассылку");
    const action = (update_id: number, from: { id: number }, data: string) =>
      bot.handle({
        update_id,
        callback_query: { id: String(update_id), from, data, message: { chat } },
      });
    await action(2, participant, "chat:resume");
    expect(store.listChats()[0]?.enabled).toBe(false);
    await bot.handle({
      update_id: 3,
      message: { chat, from: owner, text: "/grant", reply_to_message: { from: participant } },
    });
    expect(store.hasDelegate("-10", "8")).toBe(true);
    await action(4, participant, "chat:resume");
    expect(store.listChats()[0]?.enabled).toBe(true);
    await bot.handle({
      update_id: 5,
      chat_member: { chat, from: owner, new_chat_member: { status: "left", user: participant } },
    });
    await action(6, participant, "chat:pause");
    expect(store.hasDelegate("-10", "8")).toBe(false);
    expect(store.listChats()[0]?.enabled).toBe(true);

    const message = { text: "/start", chat: { id: 7, type: "private" }, from: owner };
    const personal = () => store.listChats().find(({ id }) => id === "7")?.enabled;
    await bot.handle({ update_id: 7, message });
    expect(personal()).toBe(false);
    await action(10, owner, "chat:filters");
    expect(calls.at(-1)).toContain("/exclude@test_bot");
    expect(calls.at(-1)).not.toContain("t.me/");
    await bot.handle({
      update_id: 11,
      message: { chat, from: owner, text: "/exclude@test_bot перенос, отмена" },
    });
    expect(store.listChats().find(({ id }) => id === "-10")?.filters.excludeKeywords).toEqual([
      "перенос",
      "отмена",
    ]);
    await bot.handle({
      update_id: 12,
      message: { chat, from: participant, text: "/exclude@test_bot" },
    });
    expect(store.listChats().find(({ id }) => id === "-10")?.filters.excludeKeywords).toHaveLength(
      2,
    );
    await bot.handle({ update_id: 8, message: { ...message, text: "/subscribe" } });
    expect(personal()).toBe(true);
    await bot.handle({ update_id: 9, message: { ...message, text: "/unsubscribe" } });
    expect(personal()).toBe(false);
  } finally {
    store.close();
  }
});

test("handles private commands and explicit group commands without responding to ordinary chat or duplicates", async () => {
  const store = new Store(":memory:");
  try {
    store.saveSettings({ token: "test", chatId: "", enabled: false });
    const calls: string[] = [];
    const bot = new TelegramBot(store, (url, init) => {
      const method = url.split("/").at(-1) ?? "";
      const body = typeof init.body === "string" ? init.body : "";
      calls.push(`${method} ${body}`);
      return Promise.resolve(Response.json({ ok: true, result: { username: "test_bot" } }));
    });
    const message = { text: "/start", chat: { id: 7, type: "private" }, from: { id: 7 } };
    await bot.handle({ update_id: 1, message });
    await bot.handle({ update_id: 1, message });
    expect(calls).toHaveLength(2);
    expect(calls.at(-1)).toContain("startgroup");
    await bot.handle({ update_id: 2, message: { ...message, text: "/help" } });
    expect(calls.at(-1)).toContain("Назад в меню");
    await bot.handle({ update_id: 3, callback_query: { id: "cb", data: "about", message } });
    expect(calls.at(-2)).toContain("answerCallbackQuery");
    expect(calls.at(-1)).toContain("Бот проверяет новости");
    await bot.handle({ update_id: 4, message: { ...message, text: "/unknown" } });
    expect(calls.at(-1)).toContain("Такой команды нет");
    const count = calls.length;
    const group = { ...message, chat: { id: -10, type: "group" } };
    await bot.handle({ update_id: 5, message: { ...group, text: "Привет" } });
    expect(calls).toHaveLength(count);
    await bot.handle({ update_id: 6, message: { ...group, text: "/help@test_bot" } });
    expect(calls.at(-1)).toContain('"callback_data":"chat:resume"');
    expect(calls.at(-1)).toContain('"callback_data":"chat:latest"');
    await bot.handle({ update_id: 7, message: { ...group, text: "/help@another_bot" } });
    expect(calls.at(-1)).toBe("getMe {}");
    expect(store.listChats().find((chat) => chat.id === "-10")?.canSend).toBe(true);
  } finally {
    store.close();
  }
});
