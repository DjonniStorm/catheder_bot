import { createApp } from "./app";
import { Store } from "./store";
import { deliverNext, sendMessage } from "./telegram";

const secret = process.env.WEBHOOK_SECRET ?? "";
if (secret.length < 16) {
  throw new Error("Укажи WEBHOOK_SECRET длиной не меньше 16 символов");
}

const store = new Store(process.env.API_DB ?? "api.sqlite3");
const requestPoll = async (): Promise<boolean> => {
  try {
    const reply = await fetch(process.env.POLLER_CONTROL_URL ?? "http://127.0.0.1:8002/check", {
      method: "POST",
      redirect: "error",
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(3000),
    });
    return reply.ok;
  } catch {
    return false;
  }
};

const app = createApp({ store, secret, send: sendMessage, requestPoll }).listen({
  hostname: "127.0.0.1",
  port: Number(process.env.API_PORT ?? "8000"),
  maxRequestBodySize: 1_000_000,
});
store.recover();

let stopping = false;
const runDelivery = async (): Promise<void> => {
  while (!stopping) {
    try {
      if (await deliverNext(store, sendMessage)) {
        continue;
      }
    } catch {
      console.error("Не удалось обработать очередь Telegram");
    }
    await Bun.sleep(1000);
  }
};

const delivery = runDelivery();
const shutdown = (): void => {
  stopping = true;
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
console.log(`API: ${app.server?.url.href ?? "запущен"}`);
await delivery;
await app.stop();
store.close();
