import { Elysia, t } from "elysia";
import { match } from "ts-pattern";

import type { TelegramSettings } from "@catheder/shared";

import type { PanelSessions } from "../panel-sessions";
import type { Settings, Store } from "../store";
import type { SendMessage } from "../telegram/delivery";

interface PanelOptions {
  store: Store;
  send: SendMessage;
  requestPoll: () => Promise<boolean>;
  sessions: PanelSessions;
}

const publicSettings = ({ token, chatId, enabled, richNews }: Settings): TelegramSettings => ({
  hasToken: token !== "",
  chatId,
  enabled,
  richNews: richNews === true,
});
const hasPanelHeader = (request: Request): boolean =>
  request.headers.get("x-panel-request") === "1";

const settingsBody = t.Object({
  token: t.Optional(t.String({ pattern: "^\\s*\\d+:[A-Za-z0-9_-]+\\s*$", maxLength: 200 })),
  clearToken: t.Optional(t.Boolean()),
  chatId: t.String({ pattern: "^(?:@[A-Za-z0-9_]+|-?\\d+)?$", maxLength: 100 }),
  enabled: t.Boolean(),
  richNews: t.Optional(t.Boolean()),
});

const filtersBody = t.Object({
  enabled: t.Boolean(),
  filters: t.Object({
    categories: t.Array(t.String({ maxLength: 100 })),
    includeKeywords: t.Array(t.String({ maxLength: 100 })),
    excludeKeywords: t.Array(t.String({ maxLength: 100 })),
    sources: t.Array(t.String({ maxLength: 2048 })),
    minImportance: t.Union([t.Literal("any"), t.Literal("important"), t.Literal("critical")]),
  }),
});

const createPanel = ({ store, send, requestPoll, sessions }: PanelOptions) =>
  new Elysia({ prefix: "/api" })
    .get("/session", ({ request, set }) => {
      set.headers["cache-control"] = "no-store";
      return { authenticated: sessions.authorized(request) };
    })
    .post(
      "/session/login",
      async ({ body, request, set, status }) => {
        set.headers["cache-control"] = "no-store";
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        const result = await sessions.login(body.password, request);
        return match(result)
          .with({ kind: "denied" }, () => status(401, { error: "Неверный пароль" }))
          .with({ kind: "limited" }, () => {
            set.headers["retry-after"] = "60";
            return status(429, { error: "Слишком много попыток. Попробуй через минуту." });
          })
          .with({ kind: "authenticated" }, ({ cookie }) => {
            set.headers["set-cookie"] = cookie;
            return { authenticated: true };
          })
          .exhaustive();
      },
      { body: t.Object({ password: t.String({ minLength: 1, maxLength: 256 }) }) },
    )
    .post("/session/logout", ({ request, set, status }) => {
      set.headers["cache-control"] = "no-store";
      if (!hasPanelHeader(request)) {
        return status(403, { error: "Запрос отклонён" });
      }
      set.headers["set-cookie"] = sessions.logout(request);
      return { authenticated: false };
    })
    .onBeforeHandle(({ request, set, status }) => {
      set.headers["cache-control"] = "no-store";
      if (!sessions.authorized(request)) {
        return status(401, { error: "Войди в панель" });
      }
    })
    .get("/health", () => ({ status: "ok" as const }))
    .get("/queue", () => ({ jobs: store.list() }))
    .post(
      "/queue/send",
      ({ body, request, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        return match(store.queueForChat(body.newsId, body.chatId))
          .with("queued", () => status(201, { queued: true }))
          .with("missing-news", () => status(404, { error: "Новость не найдена" }))
          .with("invalid-chat", () => status(422, { error: "Чат недоступен для отправки" }))
          .with("exists", () =>
            status(409, { error: "Для этой новости уже есть строка выбранного чата" }),
          )
          .exhaustive();
      },
      {
        body: t.Object({
          newsId: t.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
          chatId: t.String({ minLength: 1, maxLength: 100 }),
        }),
      },
    )
    .post(
      "/queue/retry",
      ({ body, request, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        const retried =
          "allFailed" in body
            ? store.retryDeliveries(null)
            : store.retryDeliveries(body.targets, body.confirmDuplicate === true);
        return { retried };
      },
      {
        body: t.Union([
          t.Object({ allFailed: t.Literal(true) }, { additionalProperties: false }),
          t.Object(
            {
              targets: t.Array(
                t.Object({
                  id: t.Integer({ minimum: 1 }),
                  chatId: t.Union([t.String({ maxLength: 100 }), t.Null()]),
                }),
                { minItems: 1, maxItems: 100 },
              ),
              confirmDuplicate: t.Optional(t.Boolean()),
            },
            { additionalProperties: false },
          ),
        ]),
      },
    )
    .get("/chats", () => ({ chats: store.listChats() }))
    .get("/users", () => ({ users: store.listUsers() }))
    .get("/telegram/events", () => ({ events: store.listTelegramEvents() }))
    .get("/poll", () => store.getPollStatus())
    .get("/poll/interval", () => ({ intervalMinutes: store.getPollInterval() }))
    .put(
      "/poll/interval",
      ({ body, request, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        store.savePollInterval(body.intervalMinutes);
        return body;
      },
      { body: t.Object({ intervalMinutes: t.Integer({ minimum: 1, maximum: 1440 }) }) },
    )
    .get("/settings", () => publicSettings(store.getSettings()))
    .put(
      "/settings",
      ({ body, request, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        const current = store.getSettings();
        const token = body.clearToken === true ? "" : (body.token?.trim() ?? current.token);
        if (body.enabled && (token === "" || body.chatId === "")) {
          return status(400, { error: "Укажи канал и токен для автопубликации" });
        }
        const settings = {
          token,
          chatId: body.chatId,
          enabled: body.enabled,
          richNews: body.richNews ?? current.richNews ?? false,
        };
        store.saveSettings(settings);
        return publicSettings(settings);
      },
      { body: settingsBody },
    )
    .put(
      "/chats/:chatId/subscription",
      ({ params, body, request, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        const chat = store.listChats().find((item) => item.id === params.chatId);
        if (chat === undefined) {
          return status(404, { error: "Чат не найден" });
        }
        store.saveChatFilters(params.chatId, body.enabled, body.filters);
        return { enabled: body.enabled, filters: body.filters };
      },
      { body: filtersBody },
    )
    .post("/telegram/test", async ({ request, status }) => {
      if (!hasPanelHeader(request)) {
        return status(403, { error: "Запрос отклонён" });
      }
      const settings = store.getSettings();
      if (settings.token === "" || settings.chatId === "") {
        return status(400, { error: "Сначала укажи канал и токен" });
      }
      const result = await send(settings, "Тестовое сообщение бота новостей кафедры.");
      return result.kind === "sent"
        ? { messageId: result.messageId }
        : status(502, { error: result.error });
    })
    .post("/poll/check", async ({ request, status }) => {
      if (!hasPanelHeader(request)) {
        return status(403, { error: "Запрос отклонён" });
      }
      return (await requestPoll())
        ? status(202, { accepted: true })
        : status(503, { error: "Сервис опроса недоступен" });
    });

export type App = ReturnType<typeof createPanel>;
export const panelRoutes = (options: PanelOptions): App => createPanel(options);
