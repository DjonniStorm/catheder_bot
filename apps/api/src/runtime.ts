import type { Store } from "./store";
import { deliverNext, sendMessage } from "./telegram/delivery";

interface RuntimeOptions {
  store: Store;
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
        if (await deliverNext(this.options.store, sendMessage)) {
          continue;
        }
      } catch {
        console.error("Не удалось обработать очередь Telegram");
      }
      await Bun.sleep(1000);
    }
  }

  stop(): void {
    this.stopping = true;
  }
}
