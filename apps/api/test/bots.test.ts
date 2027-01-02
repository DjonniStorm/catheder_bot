import { expect, test } from "bun:test";
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { News } from "@catheder/shared";

import { createApp } from "../src/app";
import { BotRegistry } from "../src/bots/registry";
import { defaultNewsFilters } from "../src/filters";
import { Store } from "../src/store";
import type { SendMessage } from "../src/telegram/delivery";

const item = (id: number): News => ({
  id,
  title: "Расписание",
  text: "Обновление расписания",
  url: `https://example.test/news/${String(id)}`,
  publishedAt: null,
});

test("persists profiles and recovers interrupted fanout and delivery after reopening SQLite", () => {
  const directory = mkdtempSync(join(tmpdir(), "catheder-bots-"));
  const connect = () => {
    const store = new Store(join(directory, "api.sqlite3"));
    const bots = new BotRegistry(store, (id) => new Store(join(directory, `${id}.sqlite3`)));
    return {
      store,
      bots,
      close: () => {
        bots.close();
        store.close();
      },
    };
  };
  let connection = connect();
  try {
    const bot = connection.bots.create("Второй бот");
    connection.bots.receive(item(1));
    expect(connection.bots.get(bot.id)?.store.claim(Date.now())?.id).toBe(1);
    expect(connection.store.receive(item(2), { fanout: [bot.id] })).toBe(true);

    connection.close();
    connection = connect();
    expect(connection.bots.get(bot.id)?.profile.name).toBe("Второй бот");
    connection.bots.flushFanout();
    expect(connection.bots.receive(item(2))).toBe(false);
    expect(
      connection.bots
        .get(bot.id)
        ?.store.list()
        .map(({ id, state }) => [id, state]),
    ).toEqual([
      [2, "pending"],
      [1, "uncertain"],
    ]);
  } finally {
    connection.close();
    for (const file of readdirSync(directory)) {
      unlinkSync(join(directory, file));
    }
    rmdirSync(directory);
  }
});

test("isolates existing settings and queue, and preserves one notification sender", async () => {
  const primary = new Store(":memory:");
  const registry = new BotRegistry(primary, () => new Store(":memory:"));
  const send: SendMessage = () => Promise.resolve({ kind: "sent", messageId: 1 });
  try {
    primary.saveSettings({ token: "123:legacy", chatId: "1", enabled: true });
    primary.receive(item(1));
    const second = registry.create("Второй бот");
    const selected = registry.get(second.id);
    if (selected === null) {
      throw new Error("Профиль не найден");
    }
    selected.store.saveSettings({ token: "456:other", chatId: "2", enabled: false });
    expect(registry.tokenInUse(second.id, "123:rotated")).toBe(true);
    expect(registry.tokenInUse(second.id, "456:rotated")).toBe(false);
    expect(selected.store.list()).toHaveLength(0);
    expect(registry.receive(item(1))).toBe(false);
    expect(registry.receive(item(2))).toBe(true);
    expect(primary.list().map(({ id }) => id)).toEqual([2, 1]);
    expect(selected.store.list().map(({ id }) => id)).toEqual([2]);
    await registry.update("default", { notifiesAdmins: true }, send);
    await registry.update(second.id, { notifiesAdmins: true, hidden: true }, send);
    expect(
      registry
        .list()
        .filter((bot) => bot.notifiesAdmins)
        .map(({ id }) => id),
    ).toEqual([second.id]);
    expect(registry.active().map(({ id }) => id)).toContain(second.id);
    expect(primary.getSettings().token).toBe("123:legacy");
  } finally {
    registry.close();
    primary.close();
  }
});

test("disables a bot, notifies active subscriptions, and skips news published while disabled", async () => {
  const primary = new Store(":memory:");
  const registry = new BotRegistry(primary, () => new Store(":memory:"));
  const targets: string[] = [];
  const send: SendMessage = (settings) => {
    targets.push(settings.chatId);
    return Promise.resolve({ kind: "sent", messageId: 1 });
  };
  try {
    primary.saveSettings({ token: "123:legacy", chatId: "1", enabled: true });
    const second = registry.create("Второй бот");
    for (const id of ["-10", "-11"]) {
      primary.saveChat({
        id,
        type: "group",
        title: id,
        username: null,
        status: "active",
        canSend: true,
        memberCount: null,
      });
      primary.saveChatFilters(id, id === "-10", defaultNewsFilters);
    }
    registry.receive(item(1));
    expect(await registry.update("default", { active: false }, send)).toMatchObject({
      bot: { active: false },
      notifications: { sent: 1, failed: 0 },
    });
    expect(targets).toEqual(["-10"]);
    expect(primary.list().every((job) => job.state === "failed")).toBe(true);
    expect(registry.active().map(({ id }) => id)).toEqual([second.id]);
    registry.receive(item(2));
    await registry.update("default", { active: true }, send);
    expect(registry.receive(item(2))).toBe(false);
    expect(primary.list().some(({ id }) => id === 2)).toBe(false);
    expect(registry.receive(item(3))).toBe(true);
    expect(primary.list().some(({ id }) => id === 3)).toBe(true);
  } finally {
    registry.close();
    primary.close();
  }
});

test("panel scopes settings and webhook events to the selected bot", async () => {
  const primary = new Store(":memory:");
  const bots = new BotRegistry(primary, () => new Store(":memory:"));
  const second = bots.create("Второй бот");
  const app = createApp({
    store: primary,
    bots,
    secret: "local-webhook-secret",
    adminPassword: "local-test-password",
    send: () => Promise.resolve({ kind: "sent", messageId: 1 }),
    requestPoll: () => Promise.resolve(true),
  });
  const request = (path: string, init?: RequestInit) =>
    app.handle(new Request(`http://localhost${path}`, init));
  try {
    const login = await request("/api/session/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-panel-request": "1" },
      body: JSON.stringify({ password: "local-test-password" }),
    });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const headers = { cookie, "x-panel-bot": second.id };
    const saved = await request("/api/settings", {
      method: "PUT",
      headers: { ...headers, "x-panel-request": "1", "content-type": "application/json" },
      body: JSON.stringify({ token: "456:second", enabled: false, chatId: "" }),
    });
    expect(saved.status).toBe(200);
    expect(primary.getSettings().token).toBe("");
    expect(bots.get(second.id)?.store.getSettings().token).toBe("456:second");
    const update = await request(`/webhooks/telegram/${second.id}`, {
      method: "POST",
      headers: {
        "x-telegram-bot-api-secret-token": "local-webhook-secret",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        update_id: 42,
        my_chat_member: {
          chat: { id: -10, title: "Группа", type: "group" },
          from: { id: 2 },
          new_chat_member: { status: "administrator" },
        },
      }),
    });
    expect(update.status).toBe(200);
    expect(await update.json()).toEqual({ accepted: true });
    expect(primary.listChats()).toHaveLength(0);
    expect(bots.get(second.id)?.store.listChats()[0]?.title).toBe("Группа");
    expect(
      (await request("/api/queue", { headers: { ...headers, "x-panel-bot": "unknown" } })).status,
    ).toBe(404);
    expect((await request("/api/bots")).status).toBe(401);
  } finally {
    bots.close();
    primary.close();
  }
});
