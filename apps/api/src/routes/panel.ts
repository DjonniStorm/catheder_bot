import { Elysia, t } from "elysia";

import type { TelegramSettings } from "@catheder/shared";

import type { Settings, Store } from "../store";
import type { SendMessage } from "../telegram";

interface PanelOptions {
  store: Store;
  send: SendMessage;
  requestPoll: () => Promise<boolean>;
}

const publicSettings = ({ token, chatId, enabled }: Settings): TelegramSettings => ({
  hasToken: token !== "",
  chatId,
  enabled,
});
const hasPanelHeader = (request: Request): boolean =>
  request.headers.get("x-panel-request") === "1";

const settingsBody = t.Object({
  token: t.Optional(t.String({ pattern: "^\\s*\\d+:[A-Za-z0-9_-]+\\s*$", maxLength: 200 })),
  clearToken: t.Optional(t.Boolean()),
  chatId: t.String({ pattern: "^(?:@[A-Za-z0-9_]+|-?\\d+)?$", maxLength: 100 }),
  enabled: t.Boolean(),
});

const createPanel = ({ store, send, requestPoll }: PanelOptions) =>
  new Elysia({ prefix: "/api" })
    .get("/health", () => ({ status: "ok" as const }))
    .get("/queue", () => ({ jobs: store.list() }))
    .get("/poll", () => store.getPollStatus())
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
        const settings = { token, chatId: body.chatId, enabled: body.enabled };
        store.saveSettings(settings);
        return publicSettings(settings);
      },
      { body: settingsBody },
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
