import { Elysia, t } from "elysia";
import { match } from "ts-pattern";

import type { NewsSourceSummary, TelegramSettings } from "@catheder/shared";

import { announcementBody, prepareAnnouncement } from "../announcements/input";
import { type BotRegistry, defaultBotId } from "../bots/registry";
import type { PanelSessions } from "../panel-sessions";
import type { Settings, Store } from "../store";
import { TelegramBot } from "../telegram/bot";
import type { SendMessage } from "../telegram/delivery";

interface PanelOptions {
  store: Store;
  bots: BotRegistry;
  send: SendMessage;
  requestPoll: () => Promise<boolean>;
  sessions: PanelSessions;
  sourceUrl: string;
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

const mergeSettings = (current: Settings, body: typeof settingsBody.static): Settings => ({
  token: body.clearToken === true ? "" : (body.token?.trim() ?? current.token),
  chatId: body.chatId,
  enabled: body.enabled,
  richNews: body.richNews ?? current.richNews ?? false,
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

const createPanel = ({ store, bots, send, requestPoll, sessions, sourceUrl }: PanelOptions) =>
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
    .get("/sources", (): { sources: NewsSourceSummary[] } => ({
      sources: [
        {
          id: "department",
          name: "Сайт кафедры",
          url: sourceUrl,
          botIds: store.sourceBotIds(),
          poll: store.getPollStatus(),
          intervalMinutes: store.getPollInterval(),
        },
      ],
    }))
    .put(
      "/bots/:botId/sources",
      ({ params, body, request, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        if (bots.get(params.botId) === null) {
          return status(404, { error: "Бот не найден" });
        }
        store.setBotSource(params.botId, body.department);
        return body;
      },
      { body: t.Object({ department: t.Boolean() }) },
    )
    .get("/news", ({ query }) => store.catalog(query.q ?? "", query.page ?? 1), {
      query: t.Object({
        q: t.Optional(t.String({ maxLength: 150 })),
        page: t.Optional(t.Numeric({ minimum: 1, maximum: 100000, multipleOf: 1 })),
      }),
    })
    .get("/bots", () => ({ bots: bots.list() }))
    .post(
      "/bots",
      ({ body, request, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        return status(201, bots.create(body.name.trim()));
      },
      { body: t.Object({ name: t.String({ minLength: 1, maxLength: 100, pattern: "\\S" }) }) },
    )
    .put(
      "/bots/:botId",
      async ({ params, body, request, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        const { name, ...patch } = body;
        const result = await bots.update(
          params.botId,
          name === undefined ? patch : { ...patch, name: name.trim() },
          send,
        );
        if (result === "busy") {
          return status(409, { error: "Бот ещё отправляет уведомления об отключении" });
        }
        return result ?? status(404, { error: "Бот не найден" });
      },
      {
        body: t.Object(
          {
            name: t.Optional(t.String({ minLength: 1, maxLength: 100, pattern: "\\S" })),
            hidden: t.Optional(t.Boolean()),
            active: t.Optional(t.Boolean()),
            notifiesAdmins: t.Optional(t.Boolean()),
          },
          { additionalProperties: false },
        ),
      },
    )
    .resolve(({ request, status }) => {
      const selected = bots.get(request.headers.get("x-panel-bot") ?? defaultBotId);
      return selected === null
        ? status(404, { error: "Бот не найден" })
        : { botStore: selected.store, botProfile: selected.profile };
    })
    .get(
      "/news/:newsId",
      ({ params, botStore, status }) => {
        const news = store.catalogNews(params.newsId);
        return news === null
          ? status(404, { error: "Новость не найдена" })
          : { news, distribution: botStore.distribution(news.id) };
      },
      {
        params: t.Object({
          newsId: t.Numeric({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER, multipleOf: 1 }),
        }),
      },
    )
    .post(
      "/news/:newsId/send",
      ({ params, body, request, botStore, botProfile, status }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        if (!botProfile.active) {
          return status(409, { error: "Бот отключён" });
        }
        const news = store.catalogNews(params.newsId);
        if (news === null) {
          return status(404, { error: "Новость не найдена" });
        }
        return match(botStore.queueCatalogNews(news, body.chatId))
          .with("queued", () => status(201, { queued: true }))
          .with("exists", () => status(409, { error: "Эта версия уже в очереди чата" }))
          .with("invalid-chat", () => status(422, { error: "Чат недоступен для отправки" }))
          .with("missing-news", () => status(404, { error: "Новость не найдена" }))
          .exhaustive();
      },
      {
        params: t.Object({
          newsId: t.Numeric({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER, multipleOf: 1 }),
        }),
        body: t.Object({ chatId: t.String({ minLength: 1, maxLength: 100 }) }),
      },
    )
    .get("/queue", ({ botStore }) => ({ jobs: botStore.list() }))
    .post(
      "/announcements",
      async ({ body, request, status, botStore, botProfile }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        if (!botProfile.active || botStore.getSettings().token === "") {
          return status(409, { error: "Выберите активного бота с токеном" });
        }
        const input = await prepareAnnouncement(body);
        if (typeof input === "string") {
          return status(422, { error: input });
        }
        const result = botStore.announcements.enqueue(input);
        return result === null
          ? status(422, { error: "Один или несколько чатов недоступны" })
          : status(201, result);
      },
      { body: announcementBody },
    )
    .get("/queue/summary", () => ({ bots: bots.queueSummary() }))
    .post(
      "/queue/:id/cancel",
      ({ params, request, status, botStore }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        return { cancelled: botStore.cancelPublication(params.id) };
      },
      {
        params: t.Object({
          id: t.Numeric({
            minimum: Number.MIN_SAFE_INTEGER,
            multipleOf: 1,
            maximum: Number.MAX_SAFE_INTEGER,
          }),
        }),
      },
    )
    .get("/notification-admins", () => ({ admins: store.notificationAdmins() }))
    .post("/notification-admins/invite", async ({ request, status }) => {
      if (!hasPanelHeader(request)) {
        return status(403, { error: "Запрос отклонён" });
      }
      const bot = bots.notificationBot();
      if (bot === null) {
        return status(409, { error: "Выберите активного бота для уведомлений" });
      }
      const url = await new TelegramBot(bot.store).adminLink(store.inviteAdmin(bot.id));
      return url === null ? status(502, { error: "Не удалось получить ссылку бота" }) : { url };
    })
    .delete("/notification-admins/:id", ({ params, request, status }) => {
      if (!hasPanelHeader(request)) {
        return status(403, { error: "Запрос отклонён" });
      }
      store.removeNotificationAdmin(params.id);
      return { removed: true };
    })
    .post(
      "/queue/send",
      ({ body, request, status, botStore, botProfile }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        if (!botProfile.active) {
          return status(409, { error: "Бот отключён" });
        }
        return match(botStore.queueForChat(body.newsId, body.chatId))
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
      ({ body, request, status, botStore, botProfile }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        if (!botProfile.active) {
          return status(409, { error: "Бот отключён" });
        }
        const retried =
          "allFailed" in body
            ? botStore.retryDeliveries(null)
            : botStore.retryDeliveries(body.targets, body.confirmDuplicate === true);
        return { retried };
      },
      {
        body: t.Union([
          t.Object({ allFailed: t.Literal(true) }, { additionalProperties: false }),
          t.Object(
            {
              targets: t.Array(
                t.Object({
                  id: t.Integer({
                    minimum: Number.MIN_SAFE_INTEGER,
                    maximum: Number.MAX_SAFE_INTEGER,
                  }),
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
    .get("/chats", ({ botStore }) => ({ chats: botStore.listChats() }))
    .get("/chats/add-link", async ({ botStore }) => ({
      url: await new TelegramBot(botStore).addGroupLink(),
    }))
    .put(
      "/chats/:chatId/block",
      ({ params, body, request, status, botStore }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        if (!botStore.listChats().some(({ id }) => id === params.chatId)) {
          return status(404, { error: "Чат не найден" });
        }
        const target = body.scope === "global" ? store : botStore;
        target.setChatBlock(params.chatId, body.scope === "global", body.blocked);
        return { block: botStore.chatBlock(params.chatId) };
      },
      {
        body: t.Object({
          scope: t.Union([t.Literal("bot"), t.Literal("global")]),
          blocked: t.Boolean(),
        }),
      },
    )
    .get("/users", ({ botStore }) => ({ users: botStore.listUsers() }))
    .get("/telegram/events", ({ botStore }) => ({ events: botStore.listTelegramEvents() }))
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
    .get("/settings", ({ botStore }) => publicSettings(botStore.getSettings()))
    .put(
      "/settings",
      ({ body, request, status, botStore, botProfile }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        const settings = mergeSettings(botStore.getSettings(), body);
        if (bots.tokenInUse(botProfile.id, settings.token)) {
          return status(409, { error: "Этот Telegram-бот уже добавлен" });
        }
        if (settings.enabled && (settings.token === "" || settings.chatId === "")) {
          return status(400, { error: "Укажи канал и токен для автопубликации" });
        }
        botStore.saveSettings(settings);
        return publicSettings(settings);
      },
      { body: settingsBody },
    )
    .put(
      "/chats/:chatId/subscription",
      ({ params, body, request, status, botStore }) => {
        if (!hasPanelHeader(request)) {
          return status(403, { error: "Запрос отклонён" });
        }
        const chat = botStore.listChats().find((item) => item.id === params.chatId);
        if (chat === undefined) {
          return status(404, { error: "Чат не найден" });
        }
        botStore.saveChatFilters(params.chatId, body.enabled, body.filters);
        return { enabled: body.enabled, filters: body.filters };
      },
      { body: filtersBody },
    )
    .post("/telegram/test", async ({ request, status, botStore, botProfile }) => {
      if (!hasPanelHeader(request)) {
        return status(403, { error: "Запрос отклонён" });
      }
      if (!botProfile.active) {
        return status(409, { error: "Бот отключён" });
      }
      const settings = botStore.getSettings();
      if (settings.token === "" || settings.chatId === "") {
        return status(400, { error: "Сначала укажи канал и токен" });
      }
      if (botStore.chatBlock(settings.chatId) !== null) {
        return status(409, { error: "Отправка в этот чат заблокирована" });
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
