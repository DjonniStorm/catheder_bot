import { TelegramPolling } from "../telegram/polling";
import type { BotRegistry } from "./registry";

export class BotPolling {
  private readonly workers = new Map<string, { poller: TelegramPolling; done: Promise<void> }>();
  private stopping = false;

  constructor(private readonly bots: BotRegistry) {}

  async run(): Promise<void> {
    while (!this.stopping) {
      const active = this.bots.active();
      const ids = new Set(active.map(({ id }) => id));
      for (const [id, worker] of this.workers) {
        if (!ids.has(id)) {
          worker.poller.stop();
        }
      }
      for (const { id, store } of active) {
        if (!this.workers.has(id)) {
          const poller = new TelegramPolling(
            store,
            () => this.bots.get(id)?.profile.active === true,
            (code, admin) => this.bots.bindAdmin(id, code, admin),
          );
          const done = poller.run().finally(() => {
            this.workers.delete(id);
          });
          this.workers.set(id, { poller, done });
        }
      }
      await Bun.sleep(1000);
    }
    await Promise.all([...this.workers.values()].map(({ done }) => done));
  }

  stop(): void {
    this.stopping = true;
    for (const { poller } of this.workers.values()) {
      poller.stop();
    }
  }
}
