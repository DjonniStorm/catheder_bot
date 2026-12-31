import { Database } from "bun:sqlite";

import type { News, PollState, PollStatus, QueueJob, TelegramSettings } from "@catheder/shared";

export interface Settings extends Omit<TelegramSettings, "hasToken"> {
  token: string;
}

interface Job extends QueueJob {
  text: string;
}

export class Store {
  private readonly db: Database;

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
    CREATE TABLE IF NOT EXISTS bot_settings (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      token TEXT NOT NULL, chatId TEXT NOT NULL, enabled INTEGER NOT NULL
    );
    INSERT OR IGNORE INTO bot_settings VALUES (1, '', '', 0);
    CREATE TABLE IF NOT EXISTS poll_state (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      checkedAt TEXT NOT NULL, ok INTEGER NOT NULL, error TEXT, nextCheckAt TEXT NOT NULL,
      lastSuccessAt TEXT
    );
  `);
  }

  close(): void {
    this.db.close();
  }

  receive(news: News): boolean {
    const insert = this.db.transaction(() => {
      const result = this.db
        .query("INSERT OR IGNORE INTO news VALUES (?, ?, ?, ?, ?)")
        .run(news.id, news.url, news.title, news.text, news.publishedAt);
      if (result.changes === 0) {
        return false;
      }
      this.db.query("INSERT INTO delivery(id) VALUES (?)").run(news.id);
      return true;
    });
    return insert.immediate();
  }

  getSettings(): Settings {
    const row = this.db
      .query<Omit<Settings, "enabled"> & { enabled: number }, []>(
        "SELECT token, chatId, enabled FROM bot_settings WHERE singleton = 1",
      )
      .get();
    if (row === null) {
      throw new Error("Missing bot settings");
    }
    return { ...row, token: row.token.trim(), enabled: row.enabled === 1 };
  }

  saveSettings(settings: Settings): void {
    this.db
      .query("UPDATE bot_settings SET token = ?, chatId = ?, enabled = ? WHERE singleton = 1")
      .run(settings.token.trim(), settings.chatId, Number(settings.enabled));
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
    return this.db
      .query<QueueJob, []>(
        `
      SELECT n.id, n.url, n.title, n.publishedAt, d.state, d.attempts, d.retryAt, d.messageId, d.error
      FROM delivery d JOIN news n USING(id) ORDER BY d.id DESC LIMIT 100
    `,
      )
      .all();
  }

  claim(now: number): Job | null {
    const claimNext = this.db.transaction(() => {
      const job = this.db
        .query<Job, []>(
          `
        SELECT n.*, d.state, d.attempts, d.retryAt, d.messageId, d.error
        FROM delivery d JOIN news n USING(id) WHERE d.state IN ('pending', 'sending')
        ORDER BY d.id LIMIT 1
      `,
        )
        .get();
      if (job?.state !== "pending" || job.retryAt > now) {
        return null;
      }
      this.db
        .query("UPDATE delivery SET state = 'sending', attempts = attempts + 1 WHERE id = ?")
        .run(job.id);
      return { ...job, attempts: job.attempts + 1 };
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

  recover(): void {
    this.db.run(
      "UPDATE delivery SET state = 'uncertain', error = 'Отправка прервана' WHERE state = 'sending'",
    );
  }
}
