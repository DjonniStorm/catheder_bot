import { timingSafeEqual } from "node:crypto";

import { Elysia, t } from "elysia";

import { type BotRegistry, defaultBotId } from "../bots/registry";
import type { Store } from "../store";
import { TelegramBot } from "../telegram/bot";

interface WebhookOptions {
  store: Store;
  secret: string;
  bots: BotRegistry;
}

const newsBody = t.Object({
  id: t.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  url: t.String({ maxLength: 2048, pattern: "^https?://" }),
  title: t.String({ minLength: 1, maxLength: 1000, pattern: "\\S" }),
  text: t.String({ minLength: 1, maxLength: 200_000, pattern: "\\S" }),
  publishedAt: t.Nullable(t.String({ maxLength: 200 })),
  catalogScan: t.Optional(t.Boolean()),
});

const pollBody = t.Object({
  checkedAt: t.String({ format: "date-time" }),
  nextCheckAt: t.String({ format: "date-time" }),
  ok: t.Boolean(),
  error: t.Nullable(t.String({ maxLength: 300 })),
  catalogScan: t.Optional(t.Boolean()),
});

const verifySecret = (request: Request, secret: string): boolean => {
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return secret !== "" && actual.length === expected.length && timingSafeEqual(actual, expected);
};

const createWebhooks = (options: WebhookOptions) =>
  new Elysia()
    .get("/webhooks/poll/interval", ({ request, status }) => {
      if (!verifySecret(request, options.secret)) {
        return status(401, { error: "Запрос отклонён" });
      }
      return { intervalMinutes: options.store.getPollInterval() };
    })
    .post(
      "/webhooks/news",
      ({ body, request, status }) => {
        if (!verifySecret(request, options.secret)) {
          return status(401, { error: "Запрос отклонён" });
        }
        const { catalogScan, ...news } = body;
        return {
          inserted: options.bots.receive(
            news,
            catalogScan === true && !options.store.sourceReady(),
          ),
        };
      },
      { body: newsBody },
    )
    .post(
      "/webhooks/poll",
      ({ body, request, status }) => {
        if (!verifySecret(request, options.secret)) {
          return status(401, { error: "Запрос отклонён" });
        }
        options.store.recordPoll(body);
        if (body.catalogScan === true && body.ok) {
          options.store.markSourceReady();
        }
        return { accepted: true };
      },
      { body: pollBody },
    )
    .post("/webhooks/telegram/:botId?", async ({ body, request, status, params }) => {
      const token = request.headers.get("x-telegram-bot-api-secret-token");
      if (options.secret === "" || token !== options.secret) {
        return status(401, { error: "Запрос отклонён" });
      }
      const botId = params.botId ?? defaultBotId;
      const selected = options.bots.get(botId);
      const accepted =
        selected?.profile.active === true &&
        (await new TelegramBot(selected.store, fetch, (code, admin) =>
          options.bots.bindAdmin(botId, code, admin),
        ).handle(body));
      return { accepted };
    });

export const webhookRoutes = (options: WebhookOptions): ReturnType<typeof createWebhooks> =>
  createWebhooks(options);
