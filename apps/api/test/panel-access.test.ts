import { expect, test } from "bun:test";

import { createApp } from "../src/app";
import { Store } from "../src/store";

const password = "local-test-password";
const secret = "local-webhook-secret";

const fixture = () => {
  const store = new Store(":memory:");
  const app = createApp({
    store,
    secret,
    adminPassword: password,
    secureCookies: true,
    send: () => Promise.resolve({ kind: "sent", messageId: 1 }),
    requestPoll: () => Promise.resolve(true),
  });
  const request = (path: string, init?: RequestInit) =>
    app.handle(new Request(`http://localhost${path}`, init));
  const login = (value: string, headers = { "x-panel-request": "1" }) =>
    request("/api/session/login", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ password: value }),
    });
  return { store, request, login };
};

test("panel requires a session and revokes it on logout", async () => {
  const { store, request, login } = fixture();
  try {
    for (const path of [
      "/api/queue",
      "/api/chats",
      "/api/users",
      "/api/settings",
      "/api/poll/interval",
      "/api/telegram/events",
    ]) {
      expect((await request(path)).status).toBe(401);
    }
    expect(await (await request("/api/session")).json()).toEqual({ authenticated: false });
    expect((await login(password, { "x-panel-request": "0" })).status).toBe(403);
    expect((await login("wrong-password")).status).toBe(401);
    const response = await login(password);
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Secure");
    const headers = { cookie: cookie.split(";")[0] ?? "" };
    expect((await request("/api/queue", { headers })).status).toBe(200);
    expect(await (await request("/api/session", { headers })).json()).toEqual({
      authenticated: true,
    });
    expect((await request("/api/session/logout", { method: "POST", headers })).status).toBe(403);
    const logout = await request("/api/session/logout", {
      method: "POST",
      headers: { ...headers, "x-panel-request": "1" },
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await request("/api/queue", { headers })).status).toBe(401);
  } finally {
    store.close();
  }
});

test("limits failed logins while health and authenticated poller access remain available", async () => {
  const { store, request, login } = fixture();
  try {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      expect((await login("wrong-password")).status).toBe(401);
    }
    const limited = await login(password);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
    expect((await request("/health")).status).toBe(200);
    expect((await request("/webhooks/poll/interval")).status).toBe(401);
    const poll = await request("/webhooks/poll/interval", {
      headers: { authorization: `Bearer ${secret}` },
    });
    expect(poll.status).toBe(200);
    expect(await poll.json()).toEqual({ intervalMinutes: null });
  } finally {
    store.close();
  }
});
