import type {
  AttachmentKind,
  CatalogNews,
  NewsDistribution,
  NewsFilters,
  NewsSourceSummary,
  NotificationAdmin,
  PanelBot,
  PollState,
  QueueJob,
  QueueSummary,
  TelegramChat,
  TelegramEvent,
  TelegramSettings,
  TelegramUser,
} from "@catheder/shared";

import { createPanelClient, panelRequests, unwrapPanelResult } from "./client";
import type { Task } from "./requests";

export class PanelApi {
  private readonly client = createPanelClient(window.location.origin);

  session(): Task<{ authenticated: boolean }> {
    return this.read("panel-session", async (signal) =>
      unwrapPanelResult(await this.client.api.session.get({ fetch: { signal } })),
    );
  }

  login(password: string): Task<{ authenticated: boolean }> {
    return panelRequests.run({ key: "panel-login", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(
        await this.client.api.session.login.post({ password }, { fetch: { signal } }),
      ),
    );
  }

  logout(): Task<{ authenticated: boolean }> {
    return panelRequests.run({ key: "panel-logout", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(
        await this.client.api.session.logout.post(undefined, { fetch: { signal } }),
      ),
    );
  }

  bots(): Task<PanelBot[]> {
    return this.read(
      "bots",
      async (signal) =>
        unwrapPanelResult(await this.client.api.bots.get({ fetch: { signal } })).bots,
    );
  }

  sources(): Task<NewsSourceSummary[]> {
    return this.read(
      "sources",
      async (signal) =>
        unwrapPanelResult(await this.client.api.sources.get({ fetch: { signal } })).sources,
    );
  }

  setDepartmentSource(botId: string, department: boolean): Task<{ department: boolean }> {
    return panelRequests.run(
      { key: `bot-source:${botId}`, policy: "exclusive" },
      async ({ signal }) =>
        unwrapPanelResult(
          await this.client.api.bots({ botId }).sources.put({ department }, { fetch: { signal } }),
        ),
    );
  }

  catalog(q: string, page: number): Task<{ items: CatalogNews[]; total: number }> {
    return this.read("catalog", async (signal) =>
      unwrapPanelResult(await this.client.api.news.get({ query: { q, page }, fetch: { signal } })),
    );
  }

  catalogNews(newsId: number): Task<{ news: CatalogNews; distribution: NewsDistribution }> {
    return this.read("catalog-news", async (signal) =>
      unwrapPanelResult(await this.client.api.news({ newsId }).get({ fetch: { signal } })),
    );
  }

  sendCatalogNews(newsId: number, chatId: string): Task<{ queued: boolean }> {
    return panelRequests.run({ key: "catalog-send", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(
        await this.client.api.news({ newsId }).send.post({ chatId }, { fetch: { signal } }),
      ),
    );
  }

  createBot(name: string): Task<PanelBot> {
    return panelRequests.run({ key: "create-bot", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(await this.client.api.bots.post({ name }, { fetch: { signal } })),
    );
  }

  updateBot(
    botId: string,
    patch: Partial<Pick<PanelBot, "name" | "active" | "hidden" | "notifiesAdmins">>,
  ): Task<{
    bot: PanelBot;
    notifications: { sent: number; failed: number };
  }> {
    return panelRequests.run(
      { key: `update-bot:${botId}`, policy: "exclusive" },
      async ({ signal }) =>
        unwrapPanelResult(await this.client.api.bots({ botId }).put(patch, { fetch: { signal } })),
    );
  }

  private read<T>(key: string, fetcher: (signal: AbortSignal) => Promise<T>): Task<T> {
    return panelRequests.run({ key, policy: "latest", retryRead: true }, ({ signal }) =>
      fetcher(signal),
    );
  }

  users(): Task<TelegramUser[]> {
    return this.read(
      "users",
      async (signal) =>
        unwrapPanelResult(await this.client.api.users.get({ fetch: { signal } })).users,
    );
  }
  chats(botId?: string): Task<TelegramChat[]> {
    const client =
      botId === undefined ? this.client : createPanelClient(window.location.origin, botId);
    return this.read(
      botId === undefined ? "chats" : `chats:${botId}`,
      async (signal) => unwrapPanelResult(await client.api.chats.get({ fetch: { signal } })).chats,
    );
  }

  createAnnouncement(
    botId: string,
    draft: {
      requestId: string;
      title: string;
      text: string;
      recipients: string[];
      kinds: AttachmentKind[];
      files: File[];
    },
  ): Task<{ id: number }> {
    const client = createPanelClient(window.location.origin, botId);
    return panelRequests.run(
      { key: "create-announcement", policy: "exclusive", timeoutMs: 120_000 },
      async ({ signal }) =>
        unwrapPanelResult(
          await client.api.announcements.post(
            {
              draft: {
                requestId: draft.requestId,
                title: draft.title,
                text: draft.text,
                recipients: draft.recipients,
                kinds: draft.kinds,
              },
              files: draft.files.length === 0 ? undefined : draft.files,
            },
            { fetch: { signal } },
          ),
        ),
    );
  }
  events(): Task<TelegramEvent[]> {
    return this.read(
      "events",
      async (signal) =>
        unwrapPanelResult(await this.client.api.telegram.events.get({ fetch: { signal } })).events,
    );
  }
  queue(): Task<QueueJob[]> {
    return this.read(
      "queue",
      async (signal) =>
        unwrapPanelResult(await this.client.api.queue.get({ fetch: { signal } })).jobs,
    );
  }
  queueSummary(): Task<QueueSummary[]> {
    return this.read(
      "queue-summary",
      async (signal) =>
        unwrapPanelResult(await this.client.api.queue.summary.get({ fetch: { signal } })).bots,
    );
  }

  cancelPublication(id: number): Task<{ cancelled: number }> {
    return panelRequests.run(
      { key: `queue-cancel:${String(id)}`, policy: "exclusive" },
      async ({ signal }) =>
        unwrapPanelResult(
          await this.client.api.queue({ id }).cancel.post(undefined, { fetch: { signal } }),
        ),
    );
  }

  notificationAdmins(): Task<NotificationAdmin[]> {
    return this.read(
      "notification-admins",
      async (signal) =>
        unwrapPanelResult(await this.client.api["notification-admins"].get({ fetch: { signal } }))
          .admins,
    );
  }

  inviteAdmin(): Task<{ url: string }> {
    return panelRequests.run({ key: "invite-admin", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(
        await this.client.api["notification-admins"].invite.post(undefined, { fetch: { signal } }),
      ),
    );
  }

  removeAdmin(id: string): Task<{ removed: boolean }> {
    return panelRequests.run(
      { key: `remove-admin:${id}`, policy: "exclusive" },
      async ({ signal }) =>
        unwrapPanelResult(
          await this.client.api["notification-admins"]({ id }).delete(undefined, {
            fetch: { signal },
          }),
        ),
    );
  }

  retryQueue(
    body:
      | { allFailed: true }
      | { targets: { id: number; chatId: string | null }[]; confirmDuplicate?: boolean },
  ): Task<{ retried: number }> {
    return panelRequests.run({ key: "queue-retry", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(await this.client.api.queue.retry.post(body, { fetch: { signal } })),
    );
  }
  sendToChat(newsId: number, chatId: string): Task<{ queued: boolean }> {
    return panelRequests.run(
      { key: "queue-send-to-chat", policy: "exclusive" },
      async ({ signal }) =>
        unwrapPanelResult(
          await this.client.api.queue.send.post({ newsId, chatId }, { fetch: { signal } }),
        ),
    );
  }
  poll(): Task<PollState> {
    return this.read("poll", async (signal) =>
      unwrapPanelResult(await this.client.api.poll.get({ fetch: { signal } })),
    );
  }
  pollInterval(): Task<{ intervalMinutes: number | null }> {
    return this.read("poll-interval", async (signal) =>
      unwrapPanelResult(await this.client.api.poll.interval.get({ fetch: { signal } })),
    );
  }

  savePollInterval(intervalMinutes: number): Task<{ intervalMinutes: number }> {
    return panelRequests.run(
      { key: "save-poll-interval", policy: "exclusive" },
      async ({ signal }) =>
        unwrapPanelResult(
          await this.client.api.poll.interval.put({ intervalMinutes }, { fetch: { signal } }),
        ),
    );
  }
  settings(): Task<TelegramSettings> {
    return this.read("settings", async (signal) =>
      unwrapPanelResult(await this.client.api.settings.get({ fetch: { signal } })),
    );
  }

  addChatLink(): Task<string | null> {
    return this.read(
      "chat-add-link",
      async (signal) =>
        unwrapPanelResult(await this.client.api.chats["add-link"].get({ fetch: { signal } })).url,
    );
  }

  chatBlock(
    id: string,
    scope: "bot" | "global",
    blocked: boolean,
  ): Task<{ block: TelegramChat["block"] }> {
    return panelRequests.run({ key: `chat-block:${id}`, policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(
        await this.client.api
          .chats({ chatId: id })
          .block.put({ scope, blocked }, { fetch: { signal } }),
      ),
    );
  }

  subscription(
    id: string,
    enabled: boolean,
    filters: NewsFilters,
  ): Task<{ enabled: boolean; filters: NewsFilters }> {
    return panelRequests.run(
      { key: `subscription:${id}`, policy: "exclusive" },
      async ({ signal }) =>
        unwrapPanelResult(
          await this.client.api
            .chats({ chatId: id })
            .subscription.put({ enabled, filters }, { fetch: { signal } }),
        ),
    );
  }

  saveSettings(
    settings: Pick<TelegramSettings, "chatId" | "enabled"> & {
      token?: string;
      clearToken?: boolean;
      richNews?: boolean;
    },
  ): Task<TelegramSettings> {
    return panelRequests.run({ key: "save-settings", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(await this.client.api.settings.put(settings, { fetch: { signal } })),
    );
  }

  testTelegram(): Task<{ messageId: number }> {
    return panelRequests.run({ key: "telegram-test", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(await this.client.api.telegram.test.post(undefined, { fetch: { signal } })),
    );
  }

  checkPoll(): Task<{ accepted: boolean }> {
    return panelRequests.run({ key: "poll-check", policy: "exclusive" }, async ({ signal }) =>
      unwrapPanelResult(await this.client.api.poll.check.post(undefined, { fetch: { signal } })),
    );
  }
}

export const panelApi = new PanelApi();
