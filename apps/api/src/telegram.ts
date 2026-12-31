import type { News } from "@catheder/shared";

import type { Settings, Store } from "./store";

type SendResult =
  | { kind: "sent"; messageId: number }
  | { kind: "retry"; error: string; delayMs: number }
  | { kind: "failed" | "uncertain"; error: string };
interface DeliveryOutcome {
  state: "sent" | "pending" | "failed" | "uncertain";
  retryAt: number;
  messageId: number | null;
  error: string | null;
}

export type SendMessage = (settings: Settings, text: string) => Promise<SendResult>;

const retryDelay = (body: unknown): number => {
  if (typeof body !== "object" || body === null || !("parameters" in body)) {
    return 30_000;
  }
  const value = body.parameters;
  if (typeof value !== "object" || value === null || !("retry_after" in value)) {
    return 30_000;
  }
  const seconds = value.retry_after;
  return typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0
    ? seconds * 1000
    : 30_000;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const telegramError = (status: number, body: unknown, token: string): string => {
  const description =
    isRecord(body) && typeof body.description === "string"
      ? body.description.trim().slice(0, 500)
      : "";
  const safe = token === "" ? description : description.replaceAll(token, "[скрыто]");
  return `Telegram HTTP ${String(status)}${safe === "" ? "" : ` · ${safe}`}`;
};

const getMessageId = (body: unknown): number | null => {
  if (!isRecord(body) || body.ok !== true || !isRecord(body.result)) {
    return null;
  }
  const { message_id: messageId } = body.result;
  return typeof messageId === "number" && Number.isSafeInteger(messageId) ? messageId : null;
};

export const sendMessage: SendMessage = async (settings, text) => {
  try {
    const response = await fetch(`https://api.telegram.org/bot${settings.token}/sendMessage`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: settings.chatId, text }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (response.status === 429 || response.status >= 500) {
      return {
        kind: "retry",
        error: telegramError(response.status, body, settings.token),
        delayMs: retryDelay(body),
      };
    }
    if (!response.ok) {
      return { kind: "failed", error: telegramError(response.status, body, settings.token) };
    }
    const messageId = getMessageId(body);
    return messageId === null
      ? { kind: "uncertain", error: "Telegram не подтвердил ID сообщения" }
      : { kind: "sent", messageId };
  } catch {
    return { kind: "uncertain", error: "Подтверждение Telegram не получено" };
  }
};

export const formatNews = (news: News): string => {
  const heading = news.publishedAt === null ? news.title : `${news.title}\n${news.publishedAt}`;
  const content = `${heading}\n\n${news.text}`;
  const link = `\n\n${news.url}`;
  const limit = 4096 - link.length;
  if (content.length <= limit) {
    return content + link;
  }
  return content.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, "") + "…" + link;
};

export const deliverNext = async (
  store: Store,
  send: SendMessage,
  now = Date.now(),
): Promise<boolean> => {
  const settings = store.getSettings();
  if (!settings.enabled || settings.token === "" || settings.chatId === "") {
    return false;
  }
  const job = store.claim(now);
  if (job === null) {
    return false;
  }
  const targetSettings = job.chatId === null ? settings : { ...settings, chatId: job.chatId };
  const result = await send(targetSettings, formatNews(job));
  const finish = (outcome: DeliveryOutcome): void => {
    if (job.chatId === null) {
      store.finish(job.id, outcome);
    } else {
      store.finishChatDelivery(job.id, job.chatId, outcome);
    }
  };
  if (result.kind === "sent") {
    const outcome = {
      state: "sent" as const,
      messageId: result.messageId,
      retryAt: 0,
      error: null,
    };
    finish(outcome);
  } else if (result.kind === "retry") {
    const wait = Math.max(result.delayMs, Math.min(900_000, 30_000 * 2 ** (job.attempts - 1)));
    const outcome = {
      state: "pending",
      retryAt: now + wait,
      messageId: null,
      error: result.error,
    } as const;
    finish(outcome);
  } else {
    const outcome = {
      state: result.kind,
      retryAt: 0,
      messageId: null,
      error: result.error,
    } as const;
    finish(outcome);
  }
  return true;
};
