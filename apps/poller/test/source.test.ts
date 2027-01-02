import { afterEach, describe, expect, test } from "bun:test";

import { NewsSource, type PollerConfig } from "../src/index";
import { loadParserRules } from "../src/source-rules";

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
  test("reads full articles across two listing pages, once per URL", async () => {
    const root = "https://is.ulstu.ru/news";
    const paths: string[] = [];
    const listing = (ids: number[]) =>
      ids
        .map(
          (id) =>
            `<article><a href="/news/view/${String(id)}"></a><h6 class="card-title">Коротко</h6></article>`,
        )
        .join("");
    const html = new Map([
      [
        root,
        listing([3, 2]) +
          '<ul class="pagination"><li><a href="/news?page=2">2</a></li><li><a href="/news?page=3">3</a></li></ul>',
      ],
      [root + "?page=2", listing([2, 1])],
      ...[1, 2, 3].map((id): [string, string] => [
        `${root}/view/${String(id)}`,
        '<main><section class="view"><h5>Заголовок</h5><time>01.01.2027 12:45</time><div class="text-lead">Полный текст</div></section></main>',
      ]),
    ]);
    globalThis.fetch = Object.assign(
      (url: string | URL | Request): Promise<Response> => {
        const requested = url instanceof Request ? url.url : url.toString();
        paths.push(requested);
        return Promise.resolve(
          new Response(html.get(requested), { status: html.has(requested) ? 200 : 404 }),
        );
      },
      { preconnect: originalFetch.preconnect },
    );
    const config: PollerConfig = {
      sourceUrl: root,
      apiUrl: "",
      secret: "",
      cursorFile: ":memory:",
      intervalMs: 300_000,
      itemSelector: "article",
    };
    const result = await new NewsSource(config, loadParserRules(root, "article")).fetch();
    expect(result.map(({ url }) => url)).toEqual([
      root + "/view/1",
      root + "/view/2",
      root + "/view/3",
    ]);
    expect(result[0]).toMatchObject({
      title: "Заголовок",
      text: "Полный текст",
      publishedAt: "2027-01-01T12:45",
    });
    expect(paths).toHaveLength(5);
  });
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
