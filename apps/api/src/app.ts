import { Elysia } from "elysia";

import { panelRoutes } from "./routes/panel";
import { staticRoutes } from "./routes/static";
import { webhookRoutes } from "./routes/webhooks";
import type { Store } from "./store";
import type { SendMessage } from "./telegram";

interface ApiOptions {
  store: Store;
  send: SendMessage;
  secret: string;
  requestPoll: () => Promise<boolean>;
}

const buildApp = (options: ApiOptions) =>
  new Elysia()
    .onError(({ code, status }) => {
      if (code === "VALIDATION" || code === "PARSE") {
        return status(400, { error: "Некорректный запрос" });
      }
      if (code === "NOT_FOUND") {
        return status(404, { error: "Маршрут не найден" });
      }
      return status(500, { error: "Внутренняя ошибка API" });
    })
    .get("/health", () => ({ status: "ok" as const }))
    .use(panelRoutes(options))
    .use(webhookRoutes(options))
    .use(staticRoutes);

export const createApp = (options: ApiOptions): ReturnType<typeof buildApp> => buildApp(options);
export type { App } from "./routes/panel";
