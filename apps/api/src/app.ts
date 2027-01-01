import { Elysia } from "elysia";
import { match } from "ts-pattern";

import { PanelSessions } from "./panel-sessions";
import { panelRoutes } from "./routes/panel";
import { staticRoutes } from "./routes/static";
import { webhookRoutes } from "./routes/webhooks";
import type { Store } from "./store";
import type { SendMessage } from "./telegram/delivery";

interface ApiOptions {
  store: Store;
  send: SendMessage;
  secret: string;
  adminPassword: string;
  secureCookies?: boolean;
  requestPoll: () => Promise<boolean>;
}

const buildApp = (options: ApiOptions) =>
  new Elysia()
    .onError(({ code, status }) =>
      match(code)
        .with("VALIDATION", "PARSE", () => status(400, { error: "Некорректный запрос" }))
        .with("NOT_FOUND", () => status(404, { error: "Маршрут не найден" }))
        .otherwise(() => status(500, { error: "Внутренняя ошибка API" })),
    )
    .get("/health", () => ({ status: "ok" as const }))
    .use(
      panelRoutes({
        ...options,
        sessions: new PanelSessions(options.adminPassword, options.secureCookies),
      }),
    )
    .use(webhookRoutes(options))
    .use(staticRoutes);

export const createApp = (options: ApiOptions): ReturnType<typeof buildApp> => buildApp(options);
export type { App } from "./routes/panel";
