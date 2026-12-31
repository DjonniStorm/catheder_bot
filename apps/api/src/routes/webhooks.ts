import { timingSafeEqual } from "node:crypto";

import { Elysia, t } from "elysia";

import type { Store } from "../store";
import { TelegramUpdateService } from "../telegram-update";

interface WebhookOptions {
  store: Store;
  secret: string;
}

const newsBody = t.Object({
  id: t.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  url: t.String({ maxLength: 2048, pattern: "^https?://" }),
  title: t.String({ minLength: 1, maxLength: 1000, pattern: "\\S" }),
  text: t.String({ minLength: 1, maxLength: 200_000, pattern: "\\S" }),
  publishedAt: t.Nullable(t.String({ maxLength: 200 })),
});

const pollBody = t.Object({
  checkedAt: t.String({ format: "date-time" }),
  nextCheckAt: t.String({ format: "date-time" }),
  ok: t.Boolean(),
  error: t.Nullable(t.String({ maxLength: 300 })),
});

const verifySecret = (request: Request, secret: string): boolean => {
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return secret !== "" && actual.length === expected.length && timingSafeEqual(actual, expected);
};

const createWebhooks = (options: WebhookOptions) =>
  new Elysia()
    .post(
      "/webhooks/news",
      ({ body, request, status }) => {
        if (!verifySecret(request, options.secret)) {
          return status(401, { error: "Запрос отклонён" });
        }
        return { inserted: options.store.receive(body) };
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
        return { accepted: true };
      },
      { body: pollBody },
    )
    .post("/webhooks/telegram", ({ body, request, status }) => {
      const token = request.headers.get("x-telegram-bot-api-secret-token");
      if (token !== options.secret) {
        return status(401, { error: "Запрос отклонён" });
      }
      const accepted = new TelegramUpdateService(options.store).handle(body);
      return { accepted };
    });

export const webhookRoutes = (options: WebhookOptions): ReturnType<typeof createWebhooks> =>
  createWebhooks(options);
