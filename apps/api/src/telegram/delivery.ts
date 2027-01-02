import { match } from "ts-pattern";

import type { News } from "@catheder/shared";

import type { Settings, Store } from "../store";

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

export type SendMessage = (
  settings: Settings,
  text: string,
  richHtml?: string,
) => Promise<SendResult>;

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

export class TelegramTransport {
  constructor(
    private readonly request: (url: string, init: RequestInit) => Promise<Response> = fetch,
  ) {}

  readonly send: SendMessage = async (settings, text, richHtml) => {
    try {
      const method = richHtml === undefined ? "sendMessage" : "sendRichMessage";
      const content = richHtml === undefined ? { text } : { rich_message: { html: richHtml } };
      const response = await this.request(
        `https://api.telegram.org/bot${settings.token}/${method}`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ chat_id: settings.chatId, ...content }),
        },
      );
      const body: unknown = await response.json().catch(() => null);
      if (response.status === 429) {
        return {
          kind: "retry",
          error: telegramError(response.status, body, settings.token),
          delayMs: retryDelay(body),
        };
      }
      if (response.status >= 500) {
        return { kind: "uncertain", error: telegramError(response.status, body, settings.token) };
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
}

export const sendMessage = new TelegramTransport().send;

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

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const formatRichNews = (news: News): string => {
  const paragraphs = news.text
    .slice(0, 24_000)
    .split(/\n+/u)
    .filter((line) => line.trim() !== "");
  const body = paragraphs
    .slice(0, 400)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
  const date = news.publishedAt === null ? "" : `<p>${escapeHtml(news.publishedAt)}</p>`;
  return `<h1>${escapeHtml(news.title)}</h1>${date}<details><summary>Подробности</summary>${body}</details><p><a href="${escapeHtml(news.url)}">Читать на сайте ↗</a></p>`;
};

export const deliverNext = async (
  store: Store,
  send: SendMessage,
  now = Date.now(),
): Promise<boolean> => {
  const settings = store.getSettings();
  if (settings.token === "") {
    return false;
  }
  const defaultChatId = settings.enabled && settings.chatId !== "" ? settings.chatId : null;
  const job = store.claim(now, defaultChatId);
  if (job === null) {
    return false;
  }
  const targetSettings = { ...settings, chatId: job.chatId ?? job.destination ?? settings.chatId };
  const result = await send(
    targetSettings,
    formatNews(job),
    settings.richNews === true ? formatRichNews(job) : undefined,
  ).catch(() => ({ kind: "uncertain" as const, error: "Подтверждение Telegram не получено" }));
  const finish = (outcome: DeliveryOutcome): void => {
    if (job.chatId === null) {
      store.finish(job.id, outcome);
    } else {
      store.finishChatDelivery(job.id, job.chatId, outcome);
    }
  };
  const outcome = match(result)
    .returnType<DeliveryOutcome>()
    .with({ kind: "sent" }, ({ messageId }) => ({
      state: "sent",
      messageId,
      retryAt: 0,
      error: null,
    }))
    .with({ kind: "retry" }, ({ delayMs, error }) => ({
      state: "pending",
      retryAt: now + Math.max(delayMs, Math.min(900_000, 30_000 * 2 ** (job.attempts - 1))),
      messageId: null,
      error,
    }))
    .otherwise(({ kind, error }) => ({ state: kind, retryAt: 0, messageId: null, error }));
  finish(outcome);
  return true;
};
