import type { NotificationAdmin } from "@catheder/shared";

import type { Store } from "../store";
import { TelegramBot } from "./bot";
import { isRecord } from "./updates";

export class TelegramPolling {
  private readonly bot: TelegramBot;
  private readonly shutdown = new AbortController();
  private token = "";
  private offset = 0;

  constructor(
    private readonly store: Store,
    private readonly isActive: () => boolean = () => true,
    bindAdmin?: (code: string, admin: NotificationAdmin) => boolean,
  ) {
    this.bot = new TelegramBot(store, fetch, bindAdmin);
  }

  stop(): void {
    this.shutdown.abort();
  }

  async run(): Promise<void> {
    while (!this.shutdown.signal.aborted && this.isActive()) {
      try {
        await this.poll();
      } catch {
        console.error("Не удалось получить входящие события Telegram");
        await Bun.sleep(2000);
      }
    }
  }

  private async poll(): Promise<void> {
    const token = this.store.getSettings().token;
    if (token === "") {
      await Bun.sleep(1000);
      return;
    }
    if (token !== this.token) {
      this.token = token;
      this.offset = 0;
    }

    const updates = await this.fetchUpdates(token);
    for (const update of updates) {
      if (
        this.shutdown.signal.aborted ||
        !this.isActive() ||
        this.store.getSettings().token !== token
      ) {
        return;
      }
      const id: unknown = isRecord(update) ? update.update_id : null;
      if (typeof id === "number" && Number.isSafeInteger(id)) {
        await this.bot.handle(update);
        this.offset = id + 1;
      }
    }
  }

  private async fetchUpdates(token: string): Promise<unknown[]> {
    const response = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      signal: AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(35_000)]),
      body: JSON.stringify({
        offset: this.offset,
        timeout: 25,
        allowed_updates: [
          "message",
          "callback_query",
          "my_chat_member",
          "chat_member",
          "channel_post",
        ],
      }),
    });
    const payload: unknown = await response.json();
    const updates = isRecord(payload) ? payload.result : null;
    if (!response.ok || !Array.isArray(updates)) {
      throw new Error(`getUpdates HTTP ${String(response.status)}`);
    }
    const result: unknown[] = updates;
    return result;
  }
}
