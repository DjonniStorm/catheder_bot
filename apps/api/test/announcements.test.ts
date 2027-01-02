import { expect, test } from "bun:test";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type AttachmentKind, planAnnouncement } from "@catheder/shared";

import { createApp } from "../src/app";
import { BotRegistry } from "../src/bots/registry";
import { Store } from "../src/store";
import { TelegramTransport, deliverNext } from "../src/telegram/delivery";

const settings = { token: "123:test", chatId: "", enabled: false };
const chat = (id: string) => ({
  id,
  type: "group" as const,
  title: `Группа ${id}`,
  username: null,
  status: "active" as const,
  canSend: true,
  memberCount: null,
});
const sent = () => Promise.resolve({ kind: "sent" as const, messageId: 7 });

test("splits text and homogeneous albums within Telegram limits", () => {
  const attachments = [
    ...Array.from({ length: 12 }, () => ({ kind: "photo" as const, name: "photo.jpg", size: 10 })),
    ...Array.from({ length: 2 }, () => ({ kind: "document" as const, name: "file.pdf", size: 10 })),
  ];
  const parts = planAnnouncement("Текст", attachments);
  expect(parts.map(({ kind, files }) => [kind, files.length])).toEqual([
    ["text", 0],
    ["photo-album", 10],
    ["photo-album", 2],
    ["document-album", 2],
  ]);
  const text = "a".repeat(4095) + "📌";
  expect(planAnnouncement(text, []).map((part) => part.text)).toEqual(["a".repeat(4095), "📌"]);
});

test("keeps attachments after restart and never retries a part with an unknown outcome", async () => {
  const directory = await mkdtemp(join(tmpdir(), "catheder-announcement-"));
  const database = join(directory, "queue.sqlite");
  let store = new Store(database);
  try {
    store.saveSettings(settings);
    store.saveChat(chat("-10"));
    store.announcements.enqueue({
      requestId: crypto.randomUUID(),
      title: "Расписание",
      chatIds: ["-10"],
      parts: [
        { kind: "text", text: "Объявление", files: [] },
        { kind: "document", text: "", files: [0] },
      ],
      files: [{ name: "agenda.pdf", mime: "application/pdf", contents: new Uint8Array([9, 8, 7]) }],
    });
    expect(store.claim(Date.now(), null)?.id).toBe(-1);
    store.close();
    store = new Store(database);
    store.recover();
    expect(store.retryDeliveries([{ id: -1, chatId: "-10" }], true)).toBe(0);
    expect(store.list().find(({ id }) => id === -1)?.state).toBe("uncertain");
    const sentFiles: number[][] = [];
    await deliverNext(store, sent, Date.now(), (_target, part) => {
      sentFiles.push([...part.files[0].contents]);
      return sent();
    });
    expect(sentFiles).toEqual([[9, 8, 7]]);
  } finally {
    store.close();
    await Promise.all(["", "-wal", "-shm"].map((suffix) => rm(database + suffix, { force: true })));
    await rmdir(directory);
  }
});

test("uploads through the authenticated API and retries only the confirmed failed part", async () => {
  const primary = new Store(":memory:");
  const bots = new BotRegistry(primary, () => new Store(":memory:"));
  try {
    const bot = bots.create("Бот объявлений");
    const store = bots.get(bot.id)?.store;
    if (store === undefined) {
      throw new Error("Не найден бот");
    }
    store.saveSettings(settings);
    store.saveChat(chat("-10"));
    store.saveChat(chat("-20"));
    const password = "local-test-password";
    const app = createApp({
      store: primary,
      bots,
      secret: "local-webhook-secret",
      adminPassword: password,
      send: sent,
      requestPoll: () => Promise.resolve(false),
    });
    const login = await app.handle(
      new Request("http://localhost/api/session/login", {
        method: "POST",
        headers: { "content-type": "application/json", "x-panel-request": "1" },
        body: JSON.stringify({ password }),
      }),
    );
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    const requestId = crypto.randomUUID();
    const submit = () => {
      const body = new FormData();
      const kinds: AttachmentKind[] = ["photo", "photo", "document"];
      body.set(
        "draft",
        JSON.stringify({
          requestId,
          title: "Расписание",
          text: "Консультация начнётся в 12:30.",
          recipients: ["-10", "-20"],
          kinds,
        }),
      );
      body.append("files", new File(["photo one"], "first.jpg", { type: "image/jpeg" }));
      body.append("files", new File(["photo two"], "second.jpg", { type: "image/jpeg" }));
      body.append("files", new File(["file"], "agenda.pdf", { type: "application/pdf" }));
      return app.handle(
        new Request("http://localhost/api/announcements", {
          method: "POST",
          headers: { cookie, "x-panel-request": "1", "x-panel-bot": bot.id },
          body,
        }),
      );
    };
    const response = await submit();
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: -1 });
    expect(await (await submit()).json()).toEqual({ id: -1 });
    expect(primary.list()).toHaveLength(0);
    expect(store.list()).toHaveLength(6);

    const calls: string[] = [];
    const telegram = new TelegramTransport((url, init) => {
      const method = url.split("/").at(-1) ?? "";
      const form = init.body instanceof FormData ? init.body : null;
      calls.push(method);
      if (method === "sendMediaGroup") {
        expect(form?.get("media")).toBe(
          '[{"type":"photo","media":"attach://file0"},{"type":"photo","media":"attach://file1"}]',
        );
        expect(form?.get("file0")).toBeInstanceOf(File);
        return Promise.resolve(
          Response.json({ ok: true, result: [{ message_id: 8 }, { message_id: 9 }] }),
        );
      }
      if (
        method === "sendDocument" &&
        form?.get("chat_id") === "-10" &&
        calls.filter((entry) => entry === "sendDocument").length === 1
      ) {
        return Promise.resolve(Response.json({ description: "Bad Request" }, { status: 400 }));
      }
      return Promise.resolve(Response.json({ ok: true, result: { message_id: 10 } }));
    });
    for (let index = 0; index < 6; index += 1) {
      expect(await deliverNext(store, sent, Date.now(), telegram.sendPart)).toBe(true);
    }
    expect(calls).toEqual([
      "sendMessage",
      "sendMessage",
      "sendMediaGroup",
      "sendMediaGroup",
      "sendDocument",
      "sendDocument",
    ]);
    const jobs = store.list();
    expect(jobs.filter(({ state }) => state === "sent")).toHaveLength(5);
    expect(
      store.retryDeliveries(
        jobs.map(({ id, chatId }) => ({ id, chatId })),
        true,
      ),
    ).toBe(1);
    expect(await deliverNext(store, sent, Date.now(), telegram.sendPart)).toBe(true);
    expect(calls.at(-1)).toBe("sendDocument");
    expect(store.list().every(({ state }) => state === "sent")).toBe(true);
    expect(store.cancelPublication(-1)).toBe(0);
  } finally {
    bots.close();
    primary.close();
  }
});
