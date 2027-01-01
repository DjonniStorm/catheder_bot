import { createApp } from "../src/app";
import { Store } from "../src/store";

const store = new Store(":memory:");
const app = createApp({
  store,
  secret: "postman-local-fixture-only",
  adminPassword: "postman-fixture-admin-only",
  send: (settings) =>
    Promise.resolve(
      settings.token === "123456:postman_fixture"
        ? { kind: "sent", messageId: 42 }
        : { kind: "failed", error: "Тестовый Telegram отклонил токен" },
    ),
  requestPoll: () => Promise.resolve(true),
}).listen({ hostname: "127.0.0.1", port: 8011 });

console.log(`Postman fixture: ${app.server?.url.href ?? "http://127.0.0.1:8011/"}`);
