import { createHash } from "node:crypto";

import * as cheerio from "cheerio";

import type { News } from "@catheder/shared";

import { type ParserRules, loadParserRules } from "./source-rules";

export interface PollerConfig {
  sourceUrl: string;
  apiUrl: string;
  secret: string;
  cursorFile: string;
  intervalMs: number;
  itemSelector: string;
}

class RetryAfterError extends Error {
  constructor(readonly delayMs: number) {
    super("Источник временно ограничил частоту запросов");
  }
}

const configFromEnv = (): PollerConfig => ({
  sourceUrl: process.env.NEWS_SOURCE_URL ?? "",
  apiUrl: process.env.API_URL ?? "http://127.0.0.1:8000",
  secret: process.env.WEBHOOK_SECRET ?? "",
  cursorFile: process.env.POLLER_CURSOR_FILE ?? "poller-cursor.txt",
  intervalMs: Number(process.env.POLLER_INTERVAL_MS ?? "300000"),
  itemSelector: process.env.NEWS_ITEM_SELECTOR ?? "article",
});

const makeId = (url: string): number => {
  const hash = createHash("sha256").update(url).digest();
  return hash.readUInt32BE(0) * 2 ** 21 + (hash.readUInt32BE(4) % 2 ** 21);
};

type Selection = ReturnType<ReturnType<typeof cheerio.load>>;

const itemText = ($item: Selection, selector: string): string => {
  const selected = $item.find(selector).first().clone();
  selected.find(".visually-hidden").remove();
  return selected.text().replace(/\s+/gu, " ").trim();
};

const retryAfterMs = (response: Response): number => {
  const value = response.headers.get("retry-after") ?? "";
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.ceil(seconds * 1000);
  }
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 300_000 : Math.max(1000, timestamp - Date.now());
};

export class NewsSource {
  constructor(
    private readonly config: PollerConfig,
    private readonly rules?: ParserRules,
  ) {}

  async fetch(): Promise<News[]> {
    if (this.rules === undefined) {
      return this.parseListing(
        await this.fetchPage(this.config.sourceUrl),
        this.config.sourceUrl,
      ).reverse();
    }
    return this.fetchCatalog(this.rules);
  }

  private async fetchPage(url: string): Promise<string> {
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
      headers: { accept: "text/html,application/xhtml+xml" },
    });
    if (response.status === 429) {
      throw new RetryAfterError(retryAfterMs(response));
    }
    if (!response.ok) {
      throw new Error(`Источник вернул HTTP ${String(response.status)}`);
    }
    return response.text();
  }

  private async fetchCatalog(rules: ParserRules): Promise<News[]> {
    const start = this.config.sourceUrl;
    const pending = [start];
    const visited = new Set<string>();
    const entries = new Map<string, News>();
    for (const url of pending) {
      if (visited.size >= rules.pagination.maxPages) {
        break;
      }
      if (visited.has(url)) {
        continue;
      }
      visited.add(url);
      const html = await this.fetchPage(url);
      for (const entry of this.parseListing(html, url, rules)) {
        entries.set(entry.url, entry);
      }
      pending.push(...this.nextPages(html, url, rules));
    }
    if (entries.size === 0) {
      throw new Error("На страницах источника не найдено ни одной карточки новости");
    }
    const result: News[] = [];
    for (const entry of [...entries.values()].reverse()) {
      result.push(await this.fetchDetails(entry, rules));
    }
    return result;
  }

  private nextPages(html: string, url: string, rules: ParserRules): string[] {
    const $ = cheerio.load(html);
    const initial = new URL(this.config.sourceUrl);
    return $(rules.pagination.selector)
      .toArray()
      .map((element) => new URL($(element).attr("href") ?? "", url))
      .filter(
        (next) =>
          next.origin === initial.origin &&
          next.pathname === initial.pathname &&
          Number(next.searchParams.get("page") ?? 1) > 1,
      )
      .map((next) => next.href);
  }

  private async fetchDetails(entry: News, rules: ParserRules): Promise<News> {
    const $ = cheerio.load(await this.fetchPage(entry.url));
    const title = $(rules.details.title).first().text().trim();
    const text = $(rules.details.text).first().text().trim();
    if (title === "" || text === "") {
      throw new Error("На странице новости не найден заголовок или текст");
    }
    return {
      ...entry,
      title,
      text,
      publishedAt: dateText($(rules.details.date).first()) ?? entry.publishedAt,
    };
  }

  private parseListing(html: string, pageUrl: string, rules?: ParserRules): News[] {
    const $ = cheerio.load(html);
    const result: News[] = [];
    const selectors = rules ?? {
      cards: this.config.itemSelector,
      link: "a[href]",
      listingTitle: "h1, h2, h3, h4, h5, h6, .title",
      listingText: "p, .description, .excerpt",
      listingDate: "time",
    };
    $(selectors.cards).each((_, element) => {
      const item = $(element);
      const link = item.find(selectors.link).first().attr("href");
      const title = itemText(item, selectors.listingTitle) || itemText(item, "a");
      if (link === undefined || title === "") {
        return;
      }
      const target = new URL(link, pageUrl);
      if (target.origin !== new URL(pageUrl).origin) {
        return;
      }
      target.hash = "";
      const url = target.href;
      result.push({
        id: makeId(url),
        url,
        title,
        text: itemText(item, selectors.listingText) || title,
        publishedAt: dateText(item.find(selectors.listingDate).first()),
      });
    });
    return result;
  }
}

const dateText = (node: Selection): string | null => {
  const raw = node.attr("datetime") ?? node.text().trim();
  const parts = /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{2}:\d{2}))?/u.exec(raw);
  if (parts !== null) {
    const [, day, month, year, time = ""] = parts;
    return `${year}-${month}-${day}${time === "" ? "" : `T${time}`}`;
  }
  return raw || null;
};

export class Poller {
  private running = false;
  private nextDelayMs: number;
  private intervalMs: number;
  private blockedUntil = 0;

  constructor(
    private readonly config: PollerConfig,
    private readonly source: NewsSource,
  ) {
    this.nextDelayMs = config.intervalMs;
    this.intervalMs = config.intervalMs;
  }

  async start(): Promise<void> {
    await this.check();
    for (;;) {
      await Bun.sleep(this.nextDelayMs);
      await this.check();
    }
  }

  async check(): Promise<boolean> {
    if (!this.canCheck()) {
      return false;
    }
    this.running = true;
    const checkedAt = new Date().toISOString();
    try {
      await this.refreshInterval();
      this.nextDelayMs = this.intervalMs;
      const news: News[] = await this.source.fetch();
      for (const item of news) {
        if (!(await this.sendNews(item))) {
          throw new Error("API не принял новость");
        }
        await Bun.write(this.config.cursorFile, item.url);
      }
      await this.sendPollStatus({ checkedAt, ok: true, error: null }, this.nextDelayMs);
      return true;
    } catch (error) {
      this.scheduleAfterFailure(error);
      await this.sendPollStatus(
        {
          checkedAt,
          ok: false,
          error: error instanceof Error ? error.message : "Ошибка источника",
        },
        this.nextDelayMs,
      ).catch(() => undefined);
      return false;
    } finally {
      this.running = false;
    }
  }

  requestCheck(): boolean {
    if (!this.canCheck()) {
      return false;
    }
    this.check().catch(() => undefined);
    return true;
  }

  private canCheck(): boolean {
    return (
      !this.running &&
      Date.now() >= this.blockedUntil &&
      this.config.sourceUrl !== "" &&
      this.config.secret.length >= 16
    );
  }

  private scheduleAfterFailure(error: unknown): void {
    if (error instanceof RetryAfterError) {
      this.blockedUntil = Date.now() + error.delayMs;
    }
    this.nextDelayMs = Math.max(this.intervalMs, this.blockedUntil - Date.now());
  }

  private async refreshInterval(): Promise<void> {
    try {
      const response = await fetch(`${this.config.apiUrl}/webhooks/poll/interval`, {
        headers: { authorization: `Bearer ${this.config.secret}` },
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      });
      const data: unknown = response.ok ? await response.json() : null;
      if (typeof data === "object" && data !== null && "intervalMinutes" in data) {
        const { intervalMinutes } = data;
        if (
          typeof intervalMinutes === "number" &&
          Number.isInteger(intervalMinutes) &&
          intervalMinutes >= 1 &&
          intervalMinutes <= 1440
        ) {
          this.intervalMs = intervalMinutes * 60_000;
        }
      }
    } catch {
      return;
    }
  }

  private async sendNews(news: News): Promise<boolean> {
    const response = await fetch(`${this.config.apiUrl}/webhooks/news`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: `Bearer ${this.config.secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ...news, catalogScan: true }),
    });
    return response.ok;
  }

  private async sendPollStatus(
    value: {
      checkedAt: string;
      ok: boolean;
      error: string | null;
    },
    delayMs: number,
  ): Promise<void> {
    const response = await fetch(`${this.config.apiUrl}/webhooks/poll`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: `Bearer ${this.config.secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...value,
        catalogScan: true,
        nextCheckAt: new Date(Date.now() + delayMs).toISOString(),
      }),
    });
    if (!response.ok) {
      throw new Error("API не принял статус опроса");
    }
  }
}

const config = configFromEnv();
if (import.meta.main) {
  const rules =
    config.sourceUrl === "" ? undefined : loadParserRules(config.sourceUrl, config.itemSelector);
  const poller = new Poller(config, new NewsSource(config, rules));
  Bun.serve({
    hostname: process.env.POLLER_HOST ?? "127.0.0.1",
    port: Number(process.env.POLLER_PORT ?? "8002"),
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/health") {
        return Response.json({ status: "ok" });
      }
      if (request.method === "POST" && url.pathname === "/check") {
        if (request.headers.get("authorization") !== `Bearer ${config.secret}`) {
          return new Response("Unauthorized", { status: 401 });
        }
        return Response.json({ accepted: poller.requestCheck() }, { status: 202 });
      }
      return new Response("Not found", { status: 404 });
    },
  });
  console.log(
    `Poller слушает ${process.env.POLLER_HOST ?? "127.0.0.1"}:${process.env.POLLER_PORT ?? "8002"}`,
  );
  await poller.start();
}
