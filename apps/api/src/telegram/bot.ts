import { match } from "ts-pattern";

import type { Store } from "../store";
import { TelegramUpdateService, idValue, record, stringValue } from "./updates";

interface Button {
  text: string;
  callback_data?: string;
  url?: string;
}

export class TelegramBot {
  private readonly updates: TelegramUpdateService;

  constructor(
    private readonly store: Store,
    private readonly transport: (url: string, init: RequestInit) => Promise<Response> = fetch,
  ) {
    this.updates = new TelegramUpdateService(store);
  }

  async handle(update: unknown): Promise<boolean> {
    if (!this.updates.handle(update)) {
      return false;
    }

    const token = this.store.getSettings().token.trim();
    const callback = record(update, "callback_query");
    const message = record(update, "message") ?? record(callback, "message");
    const chat = record(message, "chat");
    const chatId = idValue(chat, "id");
    if (token === "" || chatId === null) {
      return true;
    }

    const type = stringValue(chat, "type");
    if (type === "private") {
      await this.reply(token, chatId, callback, message);
    } else if (type === "group" || type === "supergroup") {
      await this.replyInGroup(token, chatId, record(update, "message"));
    }
    return true;
  }

  private async replyInGroup(token: string, chatId: string, message: unknown): Promise<void> {
    const command = stringValue(message, "text")?.match(/^\/(start|help)(?:@(\w+))?(?:\s|$)/iu);
    if (!command) {
      return;
    }
    const mention = command.at(2);
    if (mention !== undefined) {
      const bot = record(await this.request(token, "getMe", {}), "result");
      if (stringValue(bot, "username")?.toLowerCase() !== mention.toLowerCase()) {
        return;
      }
    }
    const reply = await this.request(token, "sendMessage", {
      chat_id: chatId,
      text: "Я публикую новости кафедры. Админ может включить рассылку для этой группы в панели.",
    });
    if (record(reply, "result") !== null) {
      this.store.markChatWritable(chatId);
    }
  }

  private async reply(
    token: string,
    chatId: string,
    callback: unknown,
    message: unknown,
  ): Promise<void> {
    const callbackId = stringValue(callback, "id");
    const command = stringValue(message, "text")?.match(/^\/(\w+)(?:\s|$)/u)?.[1];
    const action = callbackId === null ? (command ?? null) : stringValue(callback, "data");
    if (callbackId !== null) {
      await this.request(token, "answerCallbackQuery", { callback_query_id: callbackId });
    }
    if (action === null) {
      return;
    }

    const back = { text: "Назад в меню", callback_data: "start" };
    const reply = await match(action)
      .with("start", () => this.menu(token))
      .with("help", () => ({
        text: "1. Добавь бота в нужную группу или канал.\n2. Разреши отправлять сообщения.\n3. В панели открой чат и включи подписку.\n\nЕсли прав нет, попроси администратора чата.",
        buttons: [back],
      }))
      .with("about", () => ({
        text: "Бот проверяет новости кафедры.\nКаждая публикация ведёт к оригиналу.\nПравила рассылки задаёт админ чата.",
        buttons: [back],
      }))
      .otherwise(() => ({
        text: "Такой команды нет.\nОткрой /start для меню или /help для инструкции.",
        buttons: [{ text: "Открыть меню", callback_data: "start" }],
      }));

    const sent = await this.request(token, "sendMessage", {
      chat_id: chatId,
      text: reply.text,
      reply_markup: { inline_keyboard: reply.buttons.map((button) => [button]) },
    });
    if (record(sent, "result") !== null) {
      this.store.markChatWritable(chatId);
    }
  }

  private async menu(token: string): Promise<{ text: string; buttons: Button[] }> {
    const bot = await this.request(token, "getMe", {});
    const username = stringValue(record(bot, "result"), "username");
    const buttons: Button[] = [];
    if (username !== null && /^\w+$/u.test(username)) {
      buttons.push({ text: "Добавить в группу", url: `https://t.me/${username}?startgroup=true` });
    }
    buttons.push(
      { text: "Как подключить", callback_data: "help" },
      { text: "О боте", callback_data: "about" },
    );
    return {
      text: "Новости кафедры\n\nЯ публикую новости в подключённых группах и каналах. Выбери, что хочешь сделать.",
      buttons,
    };
  }

  private async request(token: string, method: string, payload: object): Promise<unknown> {
    try {
      const response = await this.transport(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  }
}
