export interface News {
  id: number;
  url: string;
  title: string;
  text: string;
  publishedAt: string | null;
}

export type DeliveryState = "pending" | "sending" | "sent" | "failed" | "uncertain";

export interface QueueJob extends Omit<News, "text"> {
  state: DeliveryState;
  attempts: number;
  retryAt: number;
  messageId: number | null;
  error: string | null;
}

export interface PollStatus {
  checkedAt: string;
  ok: boolean;
  error: string | null;
  nextCheckAt: string;
}

export interface PollState {
  latest: PollStatus | null;
  lastSuccessAt: string | null;
}

export interface TelegramSettings {
  hasToken: boolean;
  chatId: string;
  enabled: boolean;
}
