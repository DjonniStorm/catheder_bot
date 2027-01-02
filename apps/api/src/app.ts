import { Elysia } from "elysia";
import { match } from "ts-pattern";

import { BotRegistry } from "./bots/registry";
import { PanelSessions } from "./panel-sessions";
import { panelRoutes } from "./routes/panel";
import { staticRoutes } from "./routes/static";
import { webhookRoutes } from "./routes/webhooks";
import { Store } from "./store";
import type { SendMessage } from "./telegram/delivery";

interface ApiOptions {
  store: Store;
  bots?: BotRegistry;
  send: SendMessage;
  secret: string;
  adminPassword: string;
  secureCookies?: boolean;
  sourceUrl?: string;
  requestPoll: () => Promise<boolean>;
}

const buildApp = (options: ApiOptions) => {
  const bots = options.bots ?? new BotRegistry(options.store, () => new Store(":memory:"));
  return new Elysia()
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
        bots,
        sourceUrl: options.sourceUrl ?? "https://is.ulstu.ru/news",
        sessions: new PanelSessions(options.adminPassword, options.secureCookies),
      }),
    )
    .use(webhookRoutes({ ...options, bots }))
    .use(staticRoutes);
};

export const createApp = (options: ApiOptions): ReturnType<typeof buildApp> => buildApp(options);
export type { App } from "./routes/panel";
