import type { BotRegistry } from "./bots/registry";
import type { Store } from "./store";
import { deliverNext, sendMessage } from "./telegram/delivery";

interface RuntimeOptions {
  bots: BotRegistry;
  secret: string;
  pollerUrl: string;
}

export class ApiRuntime {
  private stopping = false;

  constructor(private readonly options: RuntimeOptions) {}

  async requestPoll(): Promise<boolean> {
    try {
      const response = await fetch(this.options.pollerUrl, {
        method: "POST",
        redirect: "error",
        headers: { authorization: `Bearer ${this.options.secret}` },
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) {
        return false;
      }
      const body: unknown = await response.json();
      return (
        typeof body === "object" && body !== null && "accepted" in body && body.accepted === true
      );
    } catch {
      return false;
    }
  }

  async runDelivery(): Promise<void> {
    while (!this.stopping) {
      try {
        this.options.bots.flushFanout();
      } catch {
        console.error("Не удалось распределить новости между ботами");
      }
      const deliveries = await Promise.all(
        this.options.bots.active().map(({ store }) => this.deliver(store)),
      );
      await this.options.bots.notifyUncertain(sendMessage).catch(() => {
        console.error("Не удалось обработать уведомления администраторам");
      });
      if (!deliveries.some(Boolean)) {
        await Bun.sleep(1000);
      }
    }
  }

  private async deliver(store: Store): Promise<boolean> {
    try {
      return await deliverNext(store, sendMessage);
    } catch {
      console.error("Не удалось обработать очередь Telegram");
      return false;
    }
  }

  stop(): void {
    this.stopping = true;
  }
}
