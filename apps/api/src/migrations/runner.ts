import type { Database } from "bun:sqlite";

interface Migration {
  version: number;
  name: string;
  sql: string;
}

const migrations: Migration[] = [
  {
    version: 1,
    name: "chat-subscriptions-and-telegram-events",
    sql: `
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
    `,
  },
  {
    version: 2,
    name: "telegram-rich-news",
    sql: "ALTER TABLE bot_settings ADD COLUMN richNews INTEGER NOT NULL DEFAULT 0",
  },
  {
    version: 3,
    name: "department-news-catalog",
    sql: `
      CREATE TABLE news_catalog (
        id INTEGER PRIMARY KEY, url TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL,
        publishedAt TEXT, searchTitle TEXT NOT NULL, seenAt TEXT NOT NULL
      );
      INSERT INTO news_catalog SELECT id, url, title, text, publishedAt, '', CURRENT_TIMESTAMP FROM news;
      CREATE TABLE source_baseline (singleton INTEGER PRIMARY KEY CHECK (singleton = 1));
      CREATE TABLE disabled_bot_sources (botId TEXT PRIMARY KEY REFERENCES bot_profiles(id));
      CREATE TABLE news_filter_exclusions (
        newsId INTEGER NOT NULL REFERENCES news(id), chatId TEXT NOT NULL,
        chat TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY (newsId, chatId)
      );
      CREATE TABLE catalog_snapshots (
        catalogId INTEGER NOT NULL, jobId INTEGER PRIMARY KEY REFERENCES news(id)
      );
      CREATE INDEX catalog_snapshots_catalog ON catalog_snapshots(catalogId);
    `,
  },
  {
    version: 4,
    name: "chat-access-and-subscription-pause",
    sql: `
      CREATE TABLE chat_blocks (chatId TEXT NOT NULL, global INTEGER NOT NULL, PRIMARY KEY (chatId, global));
      CREATE TABLE chat_delegates (chatId TEXT NOT NULL, userId TEXT NOT NULL, PRIMARY KEY (chatId, userId));
      CREATE TABLE chat_context (userId TEXT PRIMARY KEY, chatId TEXT NOT NULL);
      CREATE TABLE delegate_requests (
        userId TEXT PRIMARY KEY, chatId TEXT NOT NULL, requestId INTEGER NOT NULL, granted INTEGER NOT NULL
      );
      ALTER TABLE chat_delivery ADD COLUMN automatic INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE chat_delivery ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
      UPDATE chat_delivery SET automatic = 0 WHERE newsId IN (SELECT jobId FROM catalog_snapshots);
    `,
  },
];

export class MigrationRunner {
  constructor(private readonly db: Database) {}

  apply(): void {
    this.db.run(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, appliedAt TEXT NOT NULL)",
    );
    const applied = new Set(
      this.db
        .query<{ version: number }, []>("SELECT version FROM schema_migrations")
        .all()
        .map((item) => item.version),
    );
    for (const migration of migrations) {
      if (applied.has(migration.version)) {
        continue;
      }
      const apply = this.db.transaction(() => {
        this.db.run(migration.sql);
        this.db
          .query("INSERT INTO schema_migrations(version, name, appliedAt) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, new Date().toISOString());
      });
      apply.immediate();
    }
  }
}

export const availableMigrations = (): readonly Pick<Migration, "version" | "name">[] =>
  migrations.map(({ version, name }) => ({ version, name }));
