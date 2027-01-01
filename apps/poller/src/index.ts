import { createHash } from "node:crypto";

import * as cheerio from "cheerio";

import type { News } from "@catheder/shared";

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
  constructor(private readonly config: PollerConfig) {}

  async fetch(): Promise<News[]> {
    const response = await fetch(this.config.sourceUrl, {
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
    const html = await response.text();
    const $ = cheerio.load(html);
    const result: News[] = [];
    $(this.config.itemSelector).each((_, element) => {
      const item = $(element);
      const link = item.find("a[href]").first().attr("href");
      const title = itemText(item, "h1, h2, h3, h4, h5, h6, .title") || itemText(item, "a");
      if (link === undefined || title === "") {
        return;
      }
      const url = new URL(link, this.config.sourceUrl).href;
      result.push({
        id: makeId(url),
        url,
        title,
        text: itemText(item, "p, .description, .excerpt") || title,
        publishedAt: item.find("time").first().attr("datetime") ?? null,
      });
    });
    return result.reverse();
  }
}

export class Poller {
  private running = false;
  private cursor = "";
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
    this.cursor = (
      await Bun.file(this.config.cursorFile)
        .text()
        .catch(() => "")
    ).trim();
    await this.check();
    for (;;) {
      await Bun.sleep(this.nextDelayMs);
      await this.check();
    }
  }

  async check(): Promise<boolean> {
    if (
      this.running ||
      Date.now() < this.blockedUntil ||
      this.config.sourceUrl === "" ||
      this.config.secret.length < 16
    ) {
      return false;
    }
    this.running = true;
    const checkedAt = new Date().toISOString();
    try {
      await this.refreshInterval();
      this.nextDelayMs = this.intervalMs;
      const news: News[] = await this.source.fetch();
      for (const item of news) {
        const itemUrl = Reflect.get(item, "url");
        if (itemUrl === this.cursor) {
          continue;
        }
        if (!(await this.sendNews(item))) {
          return false;
        }
        this.cursor = itemUrl;
        await Bun.write(this.config.cursorFile, this.cursor);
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
      );
      return false;
    } finally {
      this.running = false;
    }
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
      body: JSON.stringify(news),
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
    await fetch(`${this.config.apiUrl}/webhooks/poll`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: `Bearer ${this.config.secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        ...value,
        nextCheckAt: new Date(Date.now() + delayMs).toISOString(),
      }),
    });
  }
}

const config = configFromEnv();
if (import.meta.main) {
  const poller = new Poller(config, new NewsSource(config));
  Bun.serve({
    hostname: process.env.POLLER_HOST ?? "127.0.0.1",
    port: Number(process.env.POLLER_PORT ?? "8002"),
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/health") {
        return Response.json({ status: "ok" });
      }
      if (request.method === "POST" && url.pathname === "/check") {
        if (request.headers.get("authorization") !== `Bearer ${config.secret}`) {
          return new Response("Unauthorized", { status: 401 });
        }
        return Response.json({ accepted: await poller.check() }, { status: 202 });
      }
      return new Response("Not found", { status: 404 });
    },
  });
  console.log(
    `Poller слушает ${process.env.POLLER_HOST ?? "127.0.0.1"}:${process.env.POLLER_PORT ?? "8002"}`,
  );
  await poller.start();
}
