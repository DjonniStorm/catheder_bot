import { afterEach, describe, expect, test } from "bun:test";

import { NewsSource, type PollerConfig } from "../src/index";

const originalFetch = globalThis.fetch;

const mockFetch = (response: Response): void => {
  globalThis.fetch = Object.assign((): Promise<Response> => Promise.resolve(response), {
    preconnect: originalFetch.preconnect,
  });
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("news source use cases", () => {
  test("parses multiple article cards and resolves relative links", async () => {
    mockFetch(
      new Response(`
        <article><h2>Вторая новость</h2><a href="/news/2">Подробнее</a><p>Текст 2</p><time datetime="2026-01-02"></time></article>
        <article><h2>Первая новость</h2><a href="/news/1">Подробнее</a><p>Текст 1</p></article>
      `),
    );
    const config: PollerConfig = {
      sourceUrl: "https://department.example/news",
      apiUrl: "http://127.0.0.1:8000",
      secret: "test-secret-with-more-than-16",
      cursorFile: ":memory:",
      intervalMs: 300_000,
      itemSelector: "article",
    };

    const result = await new NewsSource(config).fetch();
    expect(result.map((item) => item.url)).toEqual([
      "https://department.example/news/1",
      "https://department.example/news/2",
    ]);
    expect(result[1]?.publishedAt).toBe("2026-01-02");
  });

  test("fails with retry-after information on HTTP 429", async () => {
    mockFetch(new Response(null, { status: 429, headers: { "retry-after": "12" } }));
    const config: PollerConfig = {
      sourceUrl: "https://department.example/news",
      apiUrl: "http://127.0.0.1:8000",
      secret: "test-secret-with-more-than-16",
      cursorFile: ":memory:",
      intervalMs: 300_000,
      itemSelector: "article",
    };

    await expect(new NewsSource(config).fetch()).rejects.toThrow(
      "Источник временно ограничил частоту запросов",
    );
  });
});
