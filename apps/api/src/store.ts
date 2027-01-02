import { Database } from "bun:sqlite";

import { isPublicationTarget } from "@catheder/shared";
import type {
  BotProfile,
  CatalogNews,
  News,
  NewsDistribution,
  NewsFilters,
  NotificationAdmin,
  PollState,
  PollStatus,
  QueueJob,
  QueueSummary,
  TelegramChat,
  TelegramChatStatus,
  TelegramChatType,
  TelegramEvent,
  TelegramSettings,
  TelegramUser,
} from "@catheder/shared";

import { Announcements } from "./announcements/store";
import { defaultNewsFilters, newsFilterReason, parseNewsFilters } from "./filters";
import { MigrationRunner } from "./migrations/runner";

export interface Settings extends Omit<TelegramSettings, "hasToken" | "richNews"> {
  token: string;
  richNews?: boolean;
}

interface Job extends QueueJob {
  text: string;
}

export interface ChatInput {
  id: string;
  type: TelegramChatType;
  title: string | null;
  username: string | null;
  status: TelegramChatStatus;
  canSend: boolean;
  memberCount: number | null;
}

export interface UserInput {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  languageCode: string | null;
}

export class Store {
  private readonly db: Database;
  readonly announcements: Announcements;
  private globalBlocks: () => string[] = () => this.blockedChats(true);
  private sharedCatalog: ((filters: NewsFilters) => News | null) | null = null;

  constructor(path: string) {
    this.db = new Database(path, { strict: true });
    this.db.run(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS news (
      id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL,
      publishedAt TEXT
    );
    CREATE TABLE IF NOT EXISTS delivery (
      id INTEGER PRIMARY KEY REFERENCES news(id), state TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0, retryAt INTEGER NOT NULL DEFAULT 0,
      messageId INTEGER, error TEXT
    );
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT, username TEXT, status TEXT NOT NULL,
      canSend INTEGER NOT NULL DEFAULT 0, memberCount INTEGER, updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_subscriptions (
      chatId TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
      enabled INTEGER NOT NULL DEFAULT 0, filters TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT, firstName TEXT, lastName TEXT, languageCode TEXT,
      firstSeenAt TEXT NOT NULL, lastSeenAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_events (
      updateId INTEGER PRIMARY KEY, type TEXT NOT NULL, chatId TEXT, userId TEXT,
      receivedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_delivery (
      newsId INTEGER NOT NULL REFERENCES news(id) ON DELETE CASCADE,
      chatId TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      state TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
      retryAt INTEGER NOT NULL DEFAULT 0, messageId INTEGER, error TEXT,
      PRIMARY KEY (newsId, chatId)
    );
    CREATE TABLE IF NOT EXISTS bot_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      token TEXT NOT NULL, chatId TEXT NOT NULL, enabled INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO bot_settings(singleton, token, chatId, enabled) VALUES (1, '', '', 0);
    CREATE TABLE IF NOT EXISTS poll_state (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      checkedAt TEXT NOT NULL, ok INTEGER NOT NULL, error TEXT, nextCheckAt TEXT NOT NULL,
      lastSuccessAt TEXT
    );
    CREATE TABLE IF NOT EXISTS poll_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      intervalMinutes INTEGER NOT NULL CHECK (intervalMinutes BETWEEN 1 AND 1440)
    );
    CREATE TABLE IF NOT EXISTS bot_profiles (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      hidden INTEGER NOT NULL DEFAULT 0, notifiesAdmins INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO bot_profiles(id, name) VALUES ('default', 'Новости кафедры');
    CREATE UNIQUE INDEX IF NOT EXISTS bot_profiles_notification_sender
      ON bot_profiles(notifiesAdmins) WHERE notifiesAdmins = 1;
    CREATE TABLE IF NOT EXISTS bot_news_fanout (
      newsId INTEGER NOT NULL REFERENCES news(id), botId TEXT NOT NULL REFERENCES bot_profiles(id),
      PRIMARY KEY (newsId, botId)
    );
  `);
    new MigrationRunner(this.db).apply();
    this.announcements = new Announcements(this.db, () => this.listChats());
    this.indexLegacyCatalog();
  }

  private indexLegacyCatalog(): void {
    const records = this.db
      .query<{ id: number; title: string }, []>(
        "SELECT id, title FROM news_catalog WHERE searchTitle = ''",
      )
      .all();
    const update = this.db.query("UPDATE news_catalog SET searchTitle = ? WHERE id = ?");
    for (const { id, title } of records) {
      update.run(title.toLocaleLowerCase("ru-RU"), id);
    }
  }

  sourceReady(): boolean {
    return this.db.query("SELECT singleton FROM source_baseline").get() !== null;
  }

  markSourceReady(): void {
    this.db.run("INSERT OR IGNORE INTO source_baseline VALUES (1)");
  }

  sourceBotIds(): string[] {
    return this.db
      .query<{ id: string }, []>(
        "SELECT id FROM bot_profiles WHERE id NOT IN (SELECT botId FROM disabled_bot_sources)",
      )
      .all()
      .map(({ id }) => id);
  }

  setBotSource(botId: string, enabled: boolean): void {
    if (enabled) {
      this.db.query("DELETE FROM disabled_bot_sources WHERE botId = ?").run(botId);
      return;
    }
    this.db
      .transaction(() => {
        this.db.query("INSERT OR IGNORE INTO disabled_bot_sources VALUES (?)").run(botId);
        this.db.query("DELETE FROM bot_news_fanout WHERE botId = ?").run(botId);
      })
      .immediate();
  }

  ingestCatalog(
    news: News,
    options: { archive: boolean; deliver: boolean; fanout: string[] },
  ): boolean {
    return this.db
      .transaction(() => {
        const exists = this.catalogNews(news.id) !== null;
        this.db
          .query(
            `INSERT INTO news_catalog VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET url=excluded.url, title=excluded.title, text=excluded.text,
        publishedAt=excluded.publishedAt, searchTitle=excluded.searchTitle`,
          )
          .run(
            news.id,
            news.url,
            news.title,
            news.text,
            news.publishedAt,
            news.title.toLocaleLowerCase("ru-RU"),
            new Date().toISOString(),
          );
        if (exists || options.archive) {
          return !exists;
        }
        return this.receive(news, options);
      })
      .immediate();
  }

  catalogNews(id: number): CatalogNews | null {
    return this.db
      .query<CatalogNews, [number]>(
        "SELECT id, url, title, text, publishedAt, 'department' AS sourceId FROM news_catalog WHERE id = ?",
      )
      .get(id);
  }

  catalog(query: string, page: number): { items: CatalogNews[]; total: number } {
    const term = query.trim().toLocaleLowerCase("ru-RU");
    const where = "WHERE instr(searchTitle, ?) > 0 OR ? = ''";
    const total =
      this.db
        .query<{ total: number }, [string, string]>(
          `SELECT COUNT(*) AS total FROM news_catalog ${where}`,
        )
        .get(term, term)?.total ?? 0;
    const items = this.db
      .query<CatalogNews, [string, string, number]>(
        `SELECT id, url, title, text, publishedAt, 'department' AS sourceId FROM news_catalog ${where}
      ORDER BY COALESCE(publishedAt, seenAt) DESC, id DESC LIMIT 10 OFFSET ?`,
      )
      .all(term, term, (page - 1) * 10);
    return { items, total };
  }

  distribution(newsId: number): NewsDistribution {
    const deliveries =
      this.db
        .query<{ total: number }, [number, number, number]>(
          `SELECT (SELECT COUNT(*) FROM delivery WHERE id = ?) +
              (SELECT COUNT(*) FROM chat_delivery WHERE newsId = ? OR newsId IN
                (SELECT jobId FROM catalog_snapshots WHERE catalogId = ?)) AS total`,
        )
        .get(newsId, newsId, newsId)?.total ?? 0;
    const excluded = this.db
      .query<{ chat: string; reason: string }, [number]>(
        "SELECT chat, reason FROM news_filter_exclusions WHERE newsId = ? ORDER BY chat",
      )
      .all(newsId);
    return { deliveries, excluded };
  }

  queueCatalogNews(news: CatalogNews, chatId: string): ReturnType<Store["queueForChat"]> {
    const hash = new Bun.CryptoHasher("sha256")
      .update(JSON.stringify([news.id, news.title, news.text, news.publishedAt, news.url]))
      .digest();
    const snapshotId = hash.readUInt32BE(0) * 2 ** 21 + (hash.readUInt32BE(4) % 2 ** 21);
    return this.db
      .transaction(() => {
        this.db
          .query("INSERT OR IGNORE INTO news VALUES (?, ?, ?, ?, ?)")
          .run(snapshotId, news.url, news.title, news.text, news.publishedAt);
        this.db
          .query("INSERT OR IGNORE INTO catalog_snapshots VALUES (?, ?)")
          .run(news.id, snapshotId);
        return this.queueForChat(snapshotId, chatId);
      })
      .immediate();
  }

  close(): void {
    this.db.close();
  }

  botProfiles(): BotProfile[] {
    return this.db
      .query<
        {
          id: string;
          name: string;
          active: number;
          hidden: number;
          notifiesAdmins: number;
        },
        []
      >("SELECT id, name, active, hidden, notifiesAdmins FROM bot_profiles ORDER BY rowid")
      .all()
      .map((bot) => ({
        ...bot,
        active: bot.active === 1,
        hidden: bot.hidden === 1,
        notifiesAdmins: bot.notifiesAdmins === 1,
      }));
  }

  addBotProfile(id: string, name: string): void {
    this.db.query("INSERT INTO bot_profiles(id, name) VALUES (?, ?)").run(id, name);
  }

  updateBotProfile(profile: BotProfile): void {
    this.db
      .transaction(() => {
        if (profile.notifiesAdmins) {
          this.db.query("UPDATE bot_profiles SET notifiesAdmins = 0 WHERE id <> ?").run(profile.id);
        }
        this.db
          .query(
            "UPDATE bot_profiles SET name = ?, active = ?, hidden = ?, notifiesAdmins = ? WHERE id = ?",
          )
          .run(
            profile.name,
            Number(profile.active),
            Number(profile.hidden),
            Number(profile.notifiesAdmins),
            profile.id,
          );
        if (!profile.active) {
          this.db.query("DELETE FROM bot_news_fanout WHERE botId = ?").run(profile.id);
        }
      })
      .immediate();
  }

  stopPendingDeliveries(): void {
    this.db
      .transaction(() => {
        const error = "Бот был отключён";
        this.db
          .query(
            "UPDATE delivery SET state = 'failed', retryAt = 0, error = ? WHERE state = 'pending'",
          )
          .run(error);
        this.db
          .query(
            "UPDATE chat_delivery SET state = 'failed', retryAt = 0, error = ? WHERE state = 'pending'",
          )
          .run(error);
      })
      .immediate();
  }

  receive(
    news: News,
    { deliver = true, fanout = [] }: { deliver?: boolean; fanout?: string[] } = {},
  ): boolean {
    const insert = this.db.transaction(() => {
      const result = this.db
        .query("INSERT OR IGNORE INTO news VALUES (?, ?, ?, ?, ?)")
        .run(news.id, news.url, news.title, news.text, news.publishedAt);
      if (result.changes === 0) {
        return false;
      }
      const enqueue = this.db.query("INSERT INTO bot_news_fanout(newsId, botId) VALUES (?, ?)");
      for (const botId of fanout) {
        enqueue.run(news.id, botId);
      }
      if (deliver) {
        this.enqueueNews(news);
      }
      return true;
    });
    return insert.immediate();
  }

  pendingFanout(): (News & { botId: string })[] {
    return this.db
      .query<News & { botId: string }, []>(
        "SELECT n.*, f.botId FROM bot_news_fanout f JOIN news n ON n.id = f.newsId ORDER BY f.newsId LIMIT 100",
      )
      .all();
  }

  finishFanout(newsId: number, botId: string): void {
    this.db.query("DELETE FROM bot_news_fanout WHERE newsId = ? AND botId = ?").run(newsId, botId);
  }

  private enqueueNews(news: News): void {
    this.db
      .query("INSERT INTO delivery(id, destination) VALUES (?, NULLIF(?, ''))")
      .run(news.id, this.getSettings().chatId);
    const subscriptions = this.db
      .query<{ chatId: string; filters: string }, []>(
        "SELECT chatId, filters FROM chat_subscriptions WHERE enabled = 1",
      )
      .all();
    const blocked = new Set(this.deliveryBlocks());
    for (const subscription of subscriptions) {
      if (blocked.has(subscription.chatId)) {
        continue;
      }
      const reason = newsFilterReason(news, parseNewsFilters(subscription.filters));
      if (reason === null) {
        this.db
          .query("INSERT OR IGNORE INTO chat_delivery(newsId, chatId) VALUES (?, ?)")
          .run(news.id, subscription.chatId);
      } else {
        this.db
          .query(
            `INSERT INTO news_filter_exclusions
          SELECT ?, id, COALESCE(title, username, id), ? FROM chats WHERE id = ?`,
          )
          .run(news.id, reason, subscription.chatId);
      }
    }
  }

  chatRichNews(chatId: string): boolean | null {
    const value =
      this.db
        .query<{ richNews: number | null }, [string]>(
          "SELECT richNews FROM chat_subscriptions WHERE chatId = ?",
        )
        .get(chatId)?.richNews ?? null;
    return value === null ? null : value === 1;
  }

  setChatRichNews(chatId: string, enabled: boolean): void {
    this.db
      .query("UPDATE chat_subscriptions SET richNews = ? WHERE chatId = ?")
      .run(Number(enabled), chatId);
  }

  getSettings(): Settings {
    const row = this.db
      .query<Omit<Settings, "enabled" | "richNews"> & { enabled: number; richNews: number }, []>(
        "SELECT token, chatId, enabled, richNews FROM bot_settings WHERE singleton = 1",
      )
      .get();
    if (row === null) {
      throw new Error("Missing bot settings");
    }
    return {
      ...row,
      token: row.token.trim(),
      enabled: row.enabled === 1,
      richNews: row.richNews === 1,
    };
  }

  saveSettings(settings: Settings): void {
    this.db
      .query(
        "UPDATE bot_settings SET token = ?, chatId = ?, enabled = ?, richNews = COALESCE(?, richNews) WHERE singleton = 1",
      )
      .run(
        settings.token.trim(),
        settings.chatId,
        Number(settings.enabled),
        settings.richNews === undefined ? null : Number(settings.richNews),
      );
  }

  getPollInterval(): number | null {
    return (
      this.db
        .query<{ intervalMinutes: number }, []>(
          "SELECT intervalMinutes FROM poll_settings WHERE singleton = 1",
        )
        .get()?.intervalMinutes ?? null
    );
  }

  savePollInterval(intervalMinutes: number): void {
    this.db
      .query(
        "INSERT INTO poll_settings VALUES (1, ?) ON CONFLICT(singleton) DO UPDATE SET intervalMinutes = excluded.intervalMinutes",
      )
      .run(intervalMinutes);
  }

  getPollStatus(): PollState {
    const row = this.db
      .query<Omit<PollStatus, "ok"> & { ok: number; lastSuccessAt: string | null }, []>(
        "SELECT checkedAt, ok, error, nextCheckAt, lastSuccessAt FROM poll_state WHERE singleton = 1",
      )
      .get();
    if (row === null) {
      return { latest: null, lastSuccessAt: null };
    }
    const { lastSuccessAt, ...latest } = row;
    return { latest: { ...latest, ok: latest.ok === 1 }, lastSuccessAt };
  }

  recordPoll(value: PollStatus): void {
    this.db
      .query(
        `
        INSERT INTO poll_state VALUES (1, ?1, ?2, ?3, ?4, CASE WHEN ?2 THEN ?1 END)
        ON CONFLICT(singleton) DO UPDATE SET checkedAt = excluded.checkedAt, ok = excluded.ok,
          error = excluded.error, nextCheckAt = excluded.nextCheckAt,
          lastSuccessAt = COALESCE(excluded.lastSuccessAt, poll_state.lastSuccessAt)
        WHERE excluded.checkedAt >= poll_state.checkedAt
      `,
      )
      .run(value.checkedAt, Number(value.ok), value.error, value.nextCheckAt);
  }

  list(): QueueJob[] {
    const announcements = this.announcements.allMetadata();
    return this.db
      .query<QueueJob, []>(
        `
      SELECT n.id AS id, n.url, n.title, n.publishedAt, NULL AS chatId, NULL AS chatTitle, d.destination, d.state, d.attempts, d.retryAt, d.messageId, d.error
      FROM delivery d JOIN news n USING(id)
      UNION ALL
      SELECT n.id AS id, n.url, n.title, n.publishedAt, d.chatId, COALESCE(c.title, c.username) AS chatTitle, d.chatId AS destination, d.state, d.attempts, d.retryAt, d.messageId, d.error
      FROM chat_delivery d JOIN news n ON n.id = d.newsId JOIN chats c ON c.id = d.chatId
      ORDER BY publishedAt DESC, id DESC
    `,
      )
      .all()
      .map((job) => ({ ...job, announcement: announcements.get(job.id) ?? null }));
  }

  queueCounts(): Omit<QueueSummary, "id" | "name"> {
    return (
      this.db
        .query<Omit<QueueSummary, "id" | "name">, []>(
          `
      SELECT COUNT(*) FILTER (WHERE state IN ('pending', 'sending')) AS waiting,
        COUNT(*) FILTER (WHERE state = 'failed') AS failed,
        COUNT(*) FILTER (WHERE state = 'uncertain') AS uncertain
      FROM (SELECT state FROM delivery UNION ALL SELECT state FROM chat_delivery)
    `,
        )
        .get() ?? { waiting: 0, failed: 0, uncertain: 0 }
    );
  }

  cancelPublication(id: number): number {
    return this.db
      .transaction(() => {
        const defaults = this.db
          .query(
            "UPDATE delivery SET state = 'cancelled', retryAt = 0, error = NULL WHERE id = ? AND state = 'pending'",
          )
          .run(id);
        const chats = this.db
          .query(
            `UPDATE chat_delivery SET state = 'cancelled', retryAt = 0, error = NULL
            WHERE state = 'pending' AND (newsId = ? OR newsId IN (
              SELECT jobId FROM announcement_parts WHERE announcementId = ?
            ))`,
          )
          .run(id, id);
        return defaults.changes + chats.changes;
      })
      .immediate();
  }

  notificationAdmins(): NotificationAdmin[] {
    return this.db
      .query<NotificationAdmin, []>("SELECT id, name FROM notification_admins ORDER BY name")
      .all();
  }

  removeNotificationAdmin(id: string): void {
    this.db.query("DELETE FROM notification_admins WHERE id = ?").run(id);
  }

  inviteAdmin(botId: string): string {
    const code = crypto.randomUUID();
    const now = Date.now();
    this.db.query("DELETE FROM admin_invites WHERE expiresAt <= ?").run(now);
    this.db.query("INSERT INTO admin_invites VALUES (?, ?, ?)").run(code, botId, now + 15 * 60_000);
    return code;
  }

  bindNotificationAdmin(botId: string, code: string, admin: NotificationAdmin): boolean {
    return this.db
      .transaction(() => {
        const invite = this.db
          .query("DELETE FROM admin_invites WHERE code = ? AND botId = ? AND expiresAt > ?")
          .run(code, botId, Date.now());
        if (invite.changes === 0) {
          return false;
        }
        this.db
          .query("INSERT OR REPLACE INTO notification_admins VALUES (?, ?)")
          .run(admin.id, admin.name);
        return true;
      })
      .immediate();
  }

  unreportedDeliveries(
    adminId: string,
  ): Pick<QueueJob, "id" | "chatId" | "attempts" | "destination" | "title" | "chatTitle">[] {
    return this.db
      .query<
        Pick<QueueJob, "id" | "chatId" | "attempts" | "destination" | "title" | "chatTitle">,
        [string]
      >(
        `
      SELECT u.jobId AS id, NULLIF(u.chatId, '') AS chatId, u.attempt AS attempts, u.destination,
        CASE WHEN p.position IS NULL THEN n.title ELSE n.title || ' · часть ' || p.position END AS title,
        COALESCE(c.title, c.username) AS chatTitle
      FROM uncertain_deliveries u JOIN news n ON n.id = u.jobId
      LEFT JOIN chats c ON c.id = u.destination
      LEFT JOIN announcement_parts p ON p.jobId = u.jobId
      WHERE NOT EXISTS (SELECT 1 FROM delivery_alerts a WHERE a.jobId = u.jobId
        AND a.chatId = u.chatId AND a.attempt = u.attempt AND a.adminId = ?)
      ORDER BY u.rowid LIMIT 5
    `,
      )
      .all(adminId);
  }

  reserveDeliveryAlert(
    job: Pick<QueueJob, "id" | "chatId" | "attempts">,
    adminId: string,
  ): boolean {
    return (
      this.db
        .query("INSERT OR IGNORE INTO delivery_alerts VALUES (?, ?, ?, ?)")
        .run(job.id, job.chatId ?? "", job.attempts, adminId).changes === 1
    );
  }

  queueForChat(
    newsId: number,
    chatId: string,
  ): "queued" | "missing-news" | "invalid-chat" | "exists" {
    return this.db
      .transaction(() => {
        const news = this.db
          .query<{ id: number }, [number]>("SELECT id FROM news WHERE id = ? AND id > 0")
          .get(newsId);
        if (news === null) {
          return "missing-news" as const;
        }

        const chat = this.db
          .query<{ type: TelegramChatType; status: TelegramChatStatus; canSend: number }, [string]>(
            "SELECT type, status, canSend FROM chats WHERE id = ?",
          )
          .get(chatId);
        if (
          chat === null ||
          !isPublicationTarget({
            ...chat,
            canSend: chat.canSend === 1,
            block: this.chatBlock(chatId),
          })
        ) {
          return "invalid-chat" as const;
        }

        const result = this.db
          .query("INSERT OR IGNORE INTO chat_delivery(newsId, chatId, automatic) VALUES (?, ?, 0)")
          .run(newsId, chatId);
        return result.changes === 1 ? ("queued" as const) : ("exists" as const);
      })
      .immediate();
  }

  retryDeliveries(
    targets: { id: number; chatId: string | null }[] | null,
    confirmDuplicate = false,
  ): number {
    return this.db.transaction(() => {
      const state = confirmDuplicate
        ? "state IN ('pending', 'failed', 'uncertain', 'sent', 'cancelled')"
        : "state IN ('pending', 'failed', 'cancelled')";
      if (targets === null) {
        const defaults = this.db
          .query(
            "UPDATE delivery SET state = 'pending', retryAt = 0, error = NULL WHERE state = 'failed'",
          )
          .run();
        const chats = this.db
          .query(
            "UPDATE chat_delivery SET state = 'pending', retryAt = 0, error = NULL, automatic = 0, paused = 0 WHERE state = 'failed'",
          )
          .run();
        return defaults.changes + chats.changes;
      }
      let count = 0;
      const uniqueTargets = new Map(
        targets.map((target) => [JSON.stringify([target.id, target.chatId]), target]),
      );
      for (const { id, chatId } of uniqueTargets.values()) {
        const result =
          chatId === null
            ? this.db
                .query(
                  `UPDATE delivery SET state = 'pending', retryAt = 0, error = NULL, messageId = NULL WHERE id = ? AND ${state}`,
                )
                .run(id)
            : this.db
                .query(
                  `UPDATE chat_delivery SET state = 'pending', retryAt = 0, error = NULL, messageId = NULL, automatic = 0, paused = 0
                    WHERE newsId = ? AND chatId = ? AND ${state} AND (newsId > 0 OR state = 'failed')`,
                )
                .run(id, chatId);
        count += result.changes;
      }
      return count;
    })();
  }

  listChats(): TelegramChat[] {
    return this.db
      .query<
        Omit<TelegramChat, "canSend" | "enabled" | "filters" | "status" | "block"> & {
          canSend: number;
          enabled: number;
          status: TelegramChatStatus;
          filters: string;
        },
        [string]
      >(
        `SELECT c.id, c.type, c.title, c.username, c.status, c.canSend, c.memberCount,
          c.updatedAt, COALESCE(s.enabled, 0) enabled, COALESCE(s.filters, ?) filters,
          (SELECT COUNT(*) FROM chat_delegates WHERE chatId = c.id) AS delegateCount
          FROM chats c LEFT JOIN chat_subscriptions s ON s.chatId = c.id ORDER BY c.updatedAt DESC`,
      )
      .all(JSON.stringify(defaultNewsFilters))
      .map((chat) => ({
        ...chat,
        canSend: chat.canSend === 1,
        enabled: chat.enabled === 1,
        filters: parseNewsFilters(chat.filters),
        block: this.chatBlock(chat.id),
      }));
  }

  useGlobalBlocks(read: () => string[]): void {
    this.globalBlocks = read;
  }

  blockedChats(global: boolean): string[] {
    return this.db
      .query<{ chatId: string }, [number]>("SELECT chatId FROM chat_blocks WHERE global = ?")
      .all(Number(global))
      .map(({ chatId }) => chatId);
  }

  private deliveryBlocks(): string[] {
    return [...this.globalBlocks(), ...this.blockedChats(false)];
  }

  chatBlock(chatId: string): TelegramChat["block"] {
    const id = chatId.startsWith("@")
      ? (this.db
          .query<{ id: string }, [string]>("SELECT id FROM chats WHERE username = ? COLLATE NOCASE")
          .get(chatId.slice(1))?.id ?? chatId)
      : chatId;
    return this.globalBlocks().includes(id)
      ? "global"
      : this.blockedChats(false).includes(id)
        ? "bot"
        : null;
  }

  setChatBlock(chatId: string, global: boolean, blocked: boolean): void {
    this.db
      .query(
        blocked
          ? "INSERT OR IGNORE INTO chat_blocks(chatId, global) VALUES (?, ?)"
          : "DELETE FROM chat_blocks WHERE chatId = ? AND global = ?",
      )
      .run(chatId, Number(global));
  }

  hasDelegate(chatId: string, userId: string): boolean {
    return (
      this.db
        .query("SELECT 1 FROM chat_delegates WHERE chatId = ? AND userId = ?")
        .get(chatId, userId) !== null
    );
  }

  managementChat(userId: string): string | null {
    return (
      this.db
        .query<{ chatId: string }, [string]>("SELECT chatId FROM chat_context WHERE userId = ?")
        .get(userId)?.chatId ?? null
    );
  }

  setManagementChat(userId: string, chatId: string): void {
    this.db.query("INSERT OR REPLACE INTO chat_context VALUES (?, ?)").run(userId, chatId);
  }

  setDelegateRequest(userId: string, chatId: string, requestId: number, granted: boolean): void {
    this.db
      .query("INSERT OR REPLACE INTO delegate_requests VALUES (?, ?, ?, ?)")
      .run(userId, chatId, requestId, Number(granted));
  }

  takeDelegateRequest(
    userId: string,
    requestId: string,
  ): { chatId: string; granted: number } | null {
    return this.db
      .query<{ chatId: string; granted: number }, [string, string]>(
        "DELETE FROM delegate_requests WHERE userId = ? AND requestId = ? RETURNING chatId, granted",
      )
      .get(userId, requestId);
  }

  setDelegate(chatId: string, userId: string, granted: boolean): void {
    this.db
      .query(
        granted
          ? "INSERT OR IGNORE INTO chat_delegates VALUES (?, ?)"
          : "DELETE FROM chat_delegates WHERE chatId = ? AND userId = ?",
      )
      .run(chatId, userId);
  }

  useSharedCatalog(read: (filters: NewsFilters) => News | null): void {
    this.sharedCatalog = read;
  }

  latestMatchingNews(filters: NewsFilters): News | null {
    if (this.sharedCatalog !== null) {
      return this.sharedCatalog(filters);
    }
    return (
      this.db
        .query<News, []>(
          "SELECT id, url, title, text, publishedAt FROM news_catalog ORDER BY publishedAt DESC, seenAt DESC, id DESC",
        )
        .all()
        .find((news) => newsFilterReason(news, filters) === null) ?? null
    );
  }

  markChatWritable(chatId: string): void {
    this.db.query("UPDATE chats SET canSend = 1, status = 'active' WHERE id = ?").run(chatId);
  }

  saveChat(chat: ChatInput, hasMembershipUpdate = true): void {
    this.db
      .query(
        `INSERT INTO chats(id, type, title, username, status, canSend, memberCount, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET type = excluded.type, title = excluded.title,
         username = excluded.username,
         status = CASE WHEN ? THEN excluded.status ELSE chats.status END,
         canSend = CASE WHEN ? THEN excluded.canSend ELSE chats.canSend END,
         memberCount = excluded.memberCount, updatedAt = excluded.updatedAt`,
      )
      .run(
        chat.id,
        chat.type,
        chat.title,
        chat.username,
        chat.status,
        Number(chat.canSend),
        chat.memberCount,
        new Date().toISOString(),
        Number(hasMembershipUpdate),
        Number(hasMembershipUpdate),
      );
    this.db
      .query("INSERT OR IGNORE INTO chat_subscriptions(chatId, enabled, filters) VALUES (?, 0, ?)")
      .run(chat.id, JSON.stringify(defaultNewsFilters));
  }

  saveChatFilters(chatId: string, enabled: boolean, filters: NewsFilters): void {
    this.db
      .transaction(() => {
        this.db
          .query(
            `INSERT INTO chat_subscriptions(chatId, enabled, filters) VALUES (?, ?, ?)
         ON CONFLICT(chatId) DO UPDATE SET enabled = excluded.enabled, filters = excluded.filters`,
          )
          .run(chatId, Number(enabled), JSON.stringify(filters));
        if (!enabled) {
          this.db
            .query(
              `UPDATE chat_delivery SET paused = 1,
          state = CASE WHEN state = 'pending' THEN 'failed' ELSE state END,
          error = CASE WHEN state = 'pending' THEN 'Рассылка на паузе' ELSE error END
          WHERE chatId = ? AND automatic = 1 AND state IN ('pending', 'sending')`,
            )
            .run(chatId);
        }
      })
      .immediate();
  }

  saveUser(user: UserInput): void {
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET username = excluded.username, firstName = excluded.firstName,
         lastName = excluded.lastName, languageCode = excluded.languageCode, lastSeenAt = excluded.lastSeenAt`,
      )
      .run(user.id, user.username, user.firstName, user.lastName, user.languageCode, now, now);
  }

  listUsers(): TelegramUser[] {
    return this.db.query<TelegramUser, []>("SELECT * FROM users ORDER BY lastSeenAt DESC").all();
  }

  saveTelegramEvent(event: TelegramEvent): boolean {
    const result = this.db
      .query(
        "INSERT OR IGNORE INTO telegram_events(updateId, type, chatId, userId, receivedAt) VALUES (?, ?, ?, ?, ?)",
      )
      .run(event.updateId, event.type, event.chatId, event.userId, event.receivedAt);
    return result.changes > 0;
  }

  listTelegramEvents(limit = 100): TelegramEvent[] {
    return this.db
      .query<TelegramEvent, [number]>(
        "SELECT updateId, type, chatId, userId, receivedAt FROM telegram_events ORDER BY updateId DESC LIMIT ?",
      )
      .all(limit);
  }

  claim(now: number, defaultChatId: string | null = this.getSettings().chatId): Job | null {
    const blocked = this.deliveryBlocks();
    const claimNext = this.db.transaction(() => {
      const chatJob = this.db
        .query<Job, [number, string]>(
          `SELECT n.*, d.state, d.attempts, d.retryAt, d.messageId, d.error, d.chatId
           FROM chat_delivery d JOIN news n ON n.id = d.newsId
           JOIN chats c ON c.id = d.chatId
           LEFT JOIN announcement_parts p ON p.jobId = d.newsId
           WHERE d.state = 'pending' AND d.retryAt <= ? AND c.canSend = 1 AND c.status = 'active'
             AND d.chatId NOT IN (SELECT value FROM json_each(?))
             AND NOT EXISTS (
               SELECT 1 FROM announcement_parts prior JOIN chat_delivery pending ON pending.newsId = prior.jobId
               WHERE prior.announcementId = p.announcementId AND prior.position < p.position
                 AND pending.chatId = d.chatId AND pending.state IN ('pending', 'sending')
             )
           ORDER BY n.publishedAt, CASE WHEN p.jobId IS NULL THEN d.newsId ELSE -d.newsId END LIMIT 1`,
        )
        .get(now, JSON.stringify(blocked));
      if (chatJob !== null) {
        this.db
          .query(
            "UPDATE chat_delivery SET state = 'sending', attempts = attempts + 1 WHERE newsId = ? AND chatId = ?",
          )
          .run(chatJob.id, chatJob.chatId);
        return { ...chatJob, attempts: chatJob.attempts + 1 };
      }
      if (defaultChatId === null) {
        return null;
      }
      const job = this.db
        .query<Job, [string, number]>(
          `
        SELECT n.*, d.state, d.attempts, d.retryAt, d.messageId, d.error, COALESCE(d.destination, ?) AS destination
        FROM delivery d JOIN news n USING(id) WHERE d.state = 'pending' AND d.retryAt <= ?
        ORDER BY d.id
      `,
        )
        .all(defaultChatId, now)
        .find(({ destination }) => this.chatBlock(destination ?? defaultChatId) === null);
      if (job === undefined) {
        return null;
      }
      this.db
        .query(
          "UPDATE delivery SET state = 'sending', attempts = attempts + 1, destination = NULLIF(?, '') WHERE id = ?",
        )
        .run(job.destination ?? defaultChatId, job.id);
      return { ...job, attempts: job.attempts + 1, chatId: null };
    });
    return claimNext.immediate();
  }

  finish(id: number, result: Pick<Job, "state" | "retryAt" | "messageId" | "error">): void {
    this.db
      .query(
        `
      UPDATE delivery SET state = ?, retryAt = ?, messageId = ?, error = ? WHERE id = ? AND state = 'sending'
    `,
      )
      .run(result.state, result.retryAt, result.messageId, result.error, id);
  }

  finishChatDelivery(
    id: number,
    chatId: string,
    result: Pick<Job, "state" | "retryAt" | "messageId" | "error">,
  ): void {
    this.db
      .query(
        `UPDATE chat_delivery SET state = CASE WHEN paused = 1 AND $state = 'pending' THEN 'failed' ELSE $state END,
           retryAt = $retryAt, messageId = $messageId,
           error = CASE WHEN paused = 1 AND $state = 'pending' THEN 'Рассылка на паузе' ELSE $error END
         WHERE newsId = $id AND chatId = $chatId AND state = 'sending'`,
      )
      .run({ ...result, id, chatId });
  }

  recover(): void {
    this.db.run(
      "UPDATE delivery SET state = 'uncertain', error = 'Отправка прервана' WHERE state = 'sending'",
    );
    this.db.run(
      "UPDATE chat_delivery SET state = 'uncertain', error = 'Отправка прервана' WHERE state = 'sending'",
    );
  }
}
