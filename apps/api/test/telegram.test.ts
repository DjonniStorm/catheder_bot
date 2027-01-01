import { expect, test } from "bun:test";

import { Store } from "../src/store";
import { TelegramBot } from "../src/telegram/bot";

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
    expect(calls.at(-1)).toContain("Админ может включить рассылку");
    await bot.handle({ update_id: 7, message: { ...group, text: "/help@another_bot" } });
    expect(calls.at(-1)).toBe("getMe {}");
    expect(store.listChats().find((chat) => chat.id === "-10")?.canSend).toBe(true);
  } finally {
    store.close();
  }
});
