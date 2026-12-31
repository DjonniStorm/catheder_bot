import { createApp } from "./app";
import { ApiRuntime } from "./runtime";
import { Store } from "./store";
import { sendMessage } from "./telegram";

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
  send: sendMessage,
  requestPoll: () => runtime.requestPoll(),
}).listen({
  hostname: "127.0.0.1",
  port: Number(process.env.API_PORT ?? "8000"),
  maxRequestBodySize: 1_000_000,
});
store.recover();

const shutdown = (): void => {
  runtime.stop();
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
console.log(`API: ${app.server?.url.href ?? "запущен"}`);
await runtime.runDelivery();
await app.stop();
store.close();
