import { createApp } from "./app";
import { ApiRuntime } from "./runtime";
import { Store } from "./store";
import { sendMessage } from "./telegram/delivery";
import { TelegramPolling } from "./telegram/polling";

const secret = process.env.WEBHOOK_SECRET ?? "";
if (secret.length < 16) {
  throw new Error("Укажи WEBHOOK_SECRET длиной не меньше 16 символов");
}

const store = new Store(process.env.API_DB ?? "api.sqlite3");
const runtime = new ApiRuntime({
  store,
  secret,
  pollerUrl: process.env.POLLER_CONTROL_URL ?? "http://127.0.0.1:8002/check",
});
const app = createApp({
  store,
  secret,
  adminPassword: process.env.ADMIN_PASSWORD ?? "",
  secureCookies: process.env.PANEL_SECURE_COOKIES === "1",
  send: sendMessage,
  requestPoll: () => runtime.requestPoll(),
}).listen({
  hostname: process.env.API_HOST ?? "127.0.0.1",
  port: Number(process.env.API_PORT ?? "8000"),
  maxRequestBodySize: 1_000_000,
});
store.recover();
const polling = process.env.TELEGRAM_POLLING === "1" ? new TelegramPolling(store) : null;

const shutdown = (): void => {
  runtime.stop();
  polling?.stop();
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
console.log(`API: ${app.server?.url.href ?? "запущен"}`);
await Promise.all([runtime.runDelivery(), polling?.run()]);
await app.stop();
store.close();
