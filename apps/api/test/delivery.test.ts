import { expect, test } from "bun:test";

import { BotRegistry } from "../src/bots/registry";
import { Store } from "../src/store";
import { TelegramTransport, deliverNext } from "../src/telegram/delivery";

const news = {
  id: 1,
  title: "Расписание",
  text: "Текст",
  publishedAt: null,
  url: "https://example.test/1",
};
const settings = { token: "test", chatId: "-10", enabled: true };

test("retries Telegram rate limits and marks gateway errors as unconfirmed", async () => {
  const rateLimited = new TelegramTransport(() =>
    Promise.resolve(Response.json({ ok: false, parameters: { retry_after: 7 } }, { status: 429 })),
  );
  const unavailable = new TelegramTransport(() =>
    Promise.resolve(new Response("", { status: 502 })),
  );
  expect(await rateLimited.send(settings, "Текст")).toMatchObject({ kind: "retry", delayMs: 7000 });
  expect(await unavailable.send(settings, "Текст")).toMatchObject({ kind: "uncertain" });
});

test("preserves the original target when settings change and only cancels pending deliveries", async () => {
  const store = new Store(":memory:");
  try {
    store.saveSettings(settings);
    store.receive(news);
    store.saveSettings({ ...settings, chatId: "-20" });
    const targets: string[] = [];
    await deliverNext(store, (target) => {
      targets.push(target.chatId);
      return Promise.reject(new Error("timeout"));
    });
    expect(store.retryDeliveries([{ id: 1, chatId: null }])).toBe(0);
    expect(store.retryDeliveries([{ id: 1, chatId: null }], true)).toBe(1);
    const send = (target: typeof settings) => {
      targets.push(target.chatId);
      return Promise.resolve({ kind: "sent" as const, messageId: 7 });
    };
    await deliverNext(store, send);
    expect(targets).toEqual(["-10", "-10"]);
    expect(store.cancelPublication(1)).toBe(0);
    store.receive({ ...news, id: 2 });
    expect(store.cancelPublication(2)).toBe(1);
    expect(await deliverNext(store, send)).toBe(false);
    expect(store.list().find(({ id }) => id === 2)?.state).toBe("cancelled");
  } finally {
    store.close();
  }
});

test("sends one alert per attempt using the notification bot and consumes admin links once", async () => {
  const primary = new Store(":memory:");
  const bots = new BotRegistry(primary, () => new Store(":memory:"));
  try {
    const notifier = bots.create("Продовый бот");
    const admin = { id: "7", name: "Админ" };
    const send = () => Promise.resolve({ kind: "sent" as const, messageId: 10 });
    await bots.update(notifier.id, { notifiesAdmins: true }, send);
    bots.get(notifier.id)?.store.saveSettings({ ...settings, token: "prod" });
    const code = primary.inviteAdmin(notifier.id);
    expect(bots.bindAdmin("default", code, admin)).toBe(false);
    expect(bots.bindAdmin(notifier.id, code, admin)).toBe(true);
    expect(bots.bindAdmin(notifier.id, code, admin)).toBe(false);

    primary.saveSettings(settings);
    primary.receive(news);
    await deliverNext(primary, () => Promise.resolve({ kind: "uncertain", error: "Timeout" }));
    primary.retryDeliveries([{ id: 1, chatId: null }], true);
    const notices: string[] = [];
    const alert = (target: typeof settings, message: string) => {
      notices.push(message);
      expect(target).toMatchObject({ token: "prod", chatId: "7" });
      return send();
    };
    await bots.notifyUncertain(alert);
    await bots.notifyUncertain(alert);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain("Расписание");
    expect(notices[0]).toContain("-10");
  } finally {
    bots.close();
    primary.close();
  }
});
