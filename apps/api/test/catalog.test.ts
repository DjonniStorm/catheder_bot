import { expect, test } from "bun:test";

import type { News } from "@catheder/shared";

import { BotRegistry } from "../src/bots/registry";
import { Store } from "../src/store";

const item = (id: number, title = "Расписание"): News => ({
  id,
  title,
  text: "Новости",
  publishedAt: null,
  url: `https://example.test/news/${String(id)}`,
});

test("archives the baseline, deduplicates sends, and respects source assignment", () => {
  const primary = new Store(":memory:");
  const bots = new BotRegistry(primary, () => new Store(":memory:"));
  try {
    const secondary = bots.create("Второй бот");
    const other = bots.get(secondary.id)?.store;
    expect(bots.receive(item(1), true)).toBe(true);
    expect(bots.receive(item(2), true)).toBe(true);
    expect(primary.sourceReady()).toBe(false);
    primary.markSourceReady();
    expect(bots.receive(item(2))).toBe(false);
    expect(primary.list()).toHaveLength(0);
    expect(other?.list()).toHaveLength(0);
    primary.setBotSource(secondary.id, false);
    bots.receive(item(3));
    primary.setBotSource(secondary.id, true);
    bots.receive(item(3));
    bots.receive(item(4));
    expect(other?.list().map(({ id }) => id)).toEqual([4]);
    expect(primary.list().map(({ id }) => id)).toEqual([4, 3]);
    expect(primary.catalog("РАСПИСАНИЕ", 1).total).toBe(4);
  } finally {
    bots.close();
    primary.close();
  }
});

test("updates the catalog without changing queued text and allows manual delivery of the new version", () => {
  const primary = new Store(":memory:");
  const bots = new BotRegistry(primary, () => new Store(":memory:"));
  try {
    primary.saveChat({
      id: "-10",
      type: "group",
      title: "Группа",
      username: null,
      status: "active",
      canSend: true,
      memberCount: null,
    });
    bots.receive(item(1));
    expect(bots.receive(item(1, "Исправленное расписание"))).toBe(false);
    const updated = primary.catalogNews(1);
    if (updated === null) {
      throw new Error("Новость отсутствует");
    }
    expect(primary.list()[0]?.title).toBe("Расписание");
    expect(updated.title).toBe("Исправленное расписание");
    expect(primary.queueCatalogNews(updated, "-10")).toBe("queued");
    expect(primary.queueCatalogNews(updated, "-10")).toBe("exists");
    expect(primary.distribution(updated.id).deliveries).toBe(2);
    expect(primary.list().find(({ chatId }) => chatId === "-10")?.title).toBe(updated.title);
  } finally {
    bots.close();
    primary.close();
  }
});
