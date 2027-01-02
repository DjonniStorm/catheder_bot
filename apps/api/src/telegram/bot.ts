import { match } from "ts-pattern";

import type { NotificationAdmin, TelegramChat } from "@catheder/shared";

import type { Store } from "../store";
import { ChatControls } from "./chat-controls";
import { TelegramUpdateService, idValue, record, stringValue } from "./updates";

interface Button {
  text: string;
  callback_data?: string;
  url?: string;
}

const extractAction = (callback: unknown, message: unknown) => {
  const action = stringValue(callback, "data");
  if (action !== null) {
    return { action, mention: "", argument: "" };
  }
  const command = /^\/(\w+)(?:@(\w+))?(?:\s+([\s\S]*))?$/u.exec(stringValue(message, "text") ?? "");
  return {
    action: command?.[1] ?? "",
    mention: command?.[2] ?? "",
    argument: command?.[3]?.trim() ?? "",
  };
};

export class TelegramBot {
  private readonly updates: TelegramUpdateService;

  constructor(
    private readonly store: Store,
    private readonly transport: (url: string, init: RequestInit) => Promise<Response> = fetch,
    private readonly bindAdmin: (code: string, admin: NotificationAdmin) => boolean = () => false,
  ) {
    this.updates = new TelegramUpdateService(store);
  }

  async handle(update: unknown): Promise<boolean> {
    const membership = record(update, "my_chat_member");
    const memberChatId = idValue(record(membership, "chat"), "id");
    const previous = memberChatId === null ? undefined : this.chat(memberChatId);
    if (!this.updates.handle(update)) {
      return false;
    }

    const token = this.store.getSettings().token.trim();
    if (token === "") {
      return true;
    }
    const controls = new ChatControls(this.store, (method, payload) =>
      this.request(token, method, payload),
    );
    await this.welcome(controls, memberChatId, previous);
    await this.replyToUpdate(controls, token, update);
    return true;
  }

  private chat(id: string): TelegramChat | undefined {
    return this.store.listChats().find((chat) => chat.id === id);
  }

  private async welcome(
    controls: ChatControls,
    chatId: string | null,
    previous: TelegramChat | undefined,
  ): Promise<void> {
    if (chatId === null || previous?.canSend === true) {
      return;
    }
    const chat = this.chat(chatId);
    if (chat?.canSend === true && chat.type !== "private" && chat.block === null) {
      await controls.welcome(chat);
    }
  }

  private async replyToUpdate(
    controls: ChatControls,
    token: string,
    update: unknown,
  ): Promise<void> {
    const callback = record(update, "callback_query");
    const message =
      record(update, "message") ?? record(callback, "message") ?? record(update, "channel_post");
    const chatId = idValue(record(message, "chat"), "id");
    const chat = chatId === null ? undefined : this.chat(chatId);
    if (
      chat === undefined ||
      (await this.handleControls(controls, token, chat, { callback, message }))
    ) {
      return;
    }
    if (chat.type === "private") {
      await this.reply(token, chat.id, callback, message);
    } else if (chat.type === "group" || chat.type === "supergroup") {
      await this.replyInGroup(controls, token, chat, record(update, "message"));
    }
  }

  private async handleControls(
    controls: ChatControls,
    token: string,
    chat: TelegramChat,
    { callback, message }: { callback: unknown; message: unknown },
  ): Promise<boolean> {
    const userId = idValue(record(callback ?? message, "from"), "id");
    if (userId === null) {
      return false;
    }
    const command = extractAction(callback, message);
    if (command.mention !== "" && !(await this.isMentioned(token, command.mention))) {
      return true;
    }
    const { action, argument } = command;
    if (chat.type === "private") {
      return this.handlePersonal(controls, chat, { userId, action, argument, message }, () =>
        this.acknowledge(token, callback),
      );
    }
    if (
      !/^(?:chat:)?(?:resume|pause|latest|filters|include|exclude|sources|grant|revoke|rich|plain)$/u.test(
        action,
      )
    ) {
      return false;
    }
    await this.acknowledge(token, callback);
    await controls.handle(chat, userId, {
      action: action.replace(/^chat:/u, ""),
      argument,
      message,
    });
    return true;
  }

  private async handlePersonal(
    controls: ChatControls,
    chat: TelegramChat,
    {
      userId,
      action,
      argument,
      message,
    }: { userId: string; action: string; argument: string; message: unknown },
    acknowledge: () => Promise<void>,
  ): Promise<boolean> {
    if (action === "start" && argument.startsWith("admin_")) {
      await this.replyToAdminInvite(chat.id, userId, argument, message);
      return true;
    }
    if (await controls.sharedUser(userId, chat.id, record(message, "users_shared"))) {
      return true;
    }
    if (["subscribe", "unsubscribe", "latest"].includes(action)) {
      await acknowledge();
      await controls.personal(chat, action);
      return true;
    }
    return controls.handlePrivate(userId, chat.id, action, argument);
  }

  private async replyToAdminInvite(
    chatId: string,
    userId: string,
    argument: string,
    message: unknown,
  ): Promise<void> {
    const user = record(message, "from");
    const name = [stringValue(user, "first_name"), stringValue(user, "last_name")]
      .filter(Boolean)
      .join(" ");
    const bound = this.bindAdmin(argument.slice("admin_".length), {
      id: userId,
      name: name || "Администратор",
    });
    await this.request(this.store.getSettings().token.trim(), "sendMessage", {
      chat_id: chatId,
      text: bound
        ? "Аккаунт подключён. Сюда будут приходить уведомления о доставке."
        : "Ссылка недействительна. Создайте новую в панели.",
    });
  }

  private async acknowledge(token: string, callback: unknown): Promise<void> {
    const id = stringValue(callback, "id");
    if (id !== null) {
      await this.request(token, "answerCallbackQuery", { callback_query_id: id });
    }
  }

  private async isMentioned(token: string, mention: string): Promise<boolean> {
    const bot = record(await this.request(token, "getMe", {}), "result");
    return stringValue(bot, "username")?.toLowerCase() === mention.toLowerCase();
  }

  async addGroupLink(): Promise<string | null> {
    const token = this.store.getSettings().token.trim();
    return token === "" ? null : this.groupLink(token);
  }

  async adminLink(code: string): Promise<string | null> {
    const link = await this.addGroupLink();
    return link === null ? null : link.replace("?startgroup=true", `?start=admin_${code}`);
  }

  private async groupLink(token: string): Promise<string | null> {
    const bot = await this.request(token, "getMe", {});
    const username = stringValue(record(bot, "result"), "username");
    return username !== null && /^\w+$/u.test(username)
      ? `https://t.me/${username}?startgroup=true`
      : null;
  }

  private async replyInGroup(
    controls: ChatControls,
    token: string,
    chat: TelegramChat,
    message: unknown,
  ): Promise<void> {
    const command = stringValue(message, "text")?.match(/^\/(start|help)(?:@(\w+))?(?:\s|$)/iu);
    if (!command) {
      return;
    }
    const mention = command.at(2);
    if (mention !== undefined && !(await this.isMentioned(token, mention))) {
      return;
    }
    if (await controls.welcome(chat)) {
      this.store.markChatWritable(chat.id);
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
      .with("start", () => this.menu(token, chatId))
      .with("help", () => ({
        text: "1. Добавь бота в группу или канал и назначь администратором с правом писать.\n2. Нажми «Включить рассылку» в сообщении бота. В группе кнопки можно открыть командой /help.\n\nВключить рассылку может администратор чата или участник с доступом.",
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

  private async menu(token: string, chatId: string): Promise<{ text: string; buttons: Button[] }> {
    const link = await this.groupLink(token);
    const buttons: Button[] = [];
    const subscribed = this.store.listChats().some(({ id, enabled }) => id === chatId && enabled);
    buttons.push(
      {
        text: subscribed ? "Отписаться" : "Подписаться",
        callback_data: subscribed ? "unsubscribe" : "subscribe",
      },
      { text: "Последняя новость", callback_data: "latest" },
    );
    if (link !== null) {
      buttons.push({ text: "Добавить в группу", url: link });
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
      if (!response.ok) {
        console.warn(`Telegram ${method}: HTTP ${String(response.status)}`);
        return null;
      }
      return await response.json();
    } catch {
      console.warn(`Telegram ${method}: ответ не получен`);
      return null;
    }
  }
}
