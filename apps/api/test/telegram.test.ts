import { expect, test } from "bun:test";

import { Store } from "../src/store";
import { TelegramBot } from "../src/telegram/bot";

test("handles private commands and callbacks without responding to group chats or duplicate updates", async () => {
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
    await bot.handle({ update_id: 5, message: { ...message, chat: { id: -10, type: "group" } } });
    expect(calls).toHaveLength(count);
  } finally {
    store.close();
  }
});
