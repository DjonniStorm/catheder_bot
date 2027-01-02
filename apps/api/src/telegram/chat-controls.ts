import { match } from "ts-pattern";

import type { TelegramChat } from "@catheder/shared";

import { defaultNewsFilters } from "../filters";
import type { Store } from "../store";
import { formatNews } from "./delivery";
import { idValue, record, stringValue } from "./updates";

interface Button {
  text: string;
  callback_data: string;
}

type Request = (method: string, payload: object) => Promise<unknown>;
type Role = "admin" | "delegate" | "none";

const isMember = (member: Record<string, unknown> | null): boolean =>
  match(stringValue(member, "status"))
    .with("creator", "administrator", "member", () => true)
    .with("restricted", () => member?.is_member === true)
    .otherwise(() => false);

export class ChatControls {
  constructor(
    private readonly store: Store,
    private readonly request: Request,
  ) {}

  async welcome(chat: TelegramChat): Promise<void> {
    const buttons = [
      { text: "Включить рассылку", callback_data: "chat:resume" },
      { text: "Настроить фильтры", callback_data: "chat:filters" },
    ];
    await this.say(
      chat.id,
      "Бот подключён. Включите рассылку и при необходимости настройте фильтры.",
      buttons,
    );
  }

  async handle(
    chat: TelegramChat,
    userId: string,
    { action, argument, message }: { action: string; argument: string; message: unknown },
  ): Promise<void> {
    const role = await this.role(chat, userId);
    if (role === "none") {
      await this.say(
        chat.id,
        "Управлять рассылкой может администратор чата или участник с доступом.",
      );
      return;
    }
    await match(action)
      .with("resume", "pause", () => this.setEnabled(chat, action === "resume"))
      .with("latest", () => this.latest(chat, chat.id))
      .with("filters", () => this.showFilters(chat))
      .with("include", "exclude", "sources", (field) => this.filter(chat, field, argument, chat.id))
      .with("grant", "revoke", () => this.delegate(chat, role, action === "grant", message))
      .otherwise(() => Promise.resolve());
  }

  async handlePrivate(
    userId: string,
    destination: string,
    action: string,
    argument: string,
  ): Promise<boolean> {
    const opening = action === "start" && argument.startsWith("manage_");
    const managedId = opening
      ? argument.slice("manage_".length)
      : this.store.managementChat(userId);
    if (
      managedId === null ||
      !(opening || ["include", "exclude", "sources", "grant", "revoke"].includes(action))
    ) {
      return false;
    }
    const chat = this.store
      .listChats()
      .find(({ id, type }) => id === managedId && type !== "private");
    const role = chat === undefined ? "none" : await this.role(chat, userId);
    if (chat === undefined || role === "none") {
      await this.say(destination, "У вас нет доступа к настройкам этого чата.");
      return true;
    }
    if (opening) {
      this.store.setManagementChat(userId, chat.id);
      await this.filterHelp(chat, destination);
    } else {
      await match(action)
        .with("include", "exclude", "sources", (field) =>
          this.filter(chat, field, argument, destination),
        )
        .with("grant", "revoke", (permission) =>
          this.pickDelegate(chat, { userId, destination }, role, permission === "grant"),
        )
        .otherwise(() => Promise.resolve());
    }
    return true;
  }

  async sharedUser(userId: string, destination: string, shared: unknown): Promise<boolean> {
    const requestId = idValue(shared, "request_id");
    const users = record(shared, "users");
    const target = idValue(record(users, "0"), "user_id");
    if (requestId === null || target === null) {
      return false;
    }
    const pending = this.store.takeDelegateRequest(userId, requestId);
    const chat = this.store.listChats().find(({ id }) => id === pending?.chatId);
    if (pending === null || chat === undefined || (await this.role(chat, userId)) !== "admin") {
      await this.say(
        destination,
        "Запрос недействителен. Откройте настройки чата и выберите участника снова.",
      );
      return true;
    }
    await this.changeDelegate(chat, target, pending.granted === 1, destination);
    return true;
  }

  async personal(chat: TelegramChat, action: string): Promise<void> {
    if (action === "latest") {
      await this.latest(chat, chat.id);
      return;
    }
    const enabled = action === "subscribe";
    this.store.saveChatFilters(chat.id, enabled, defaultNewsFilters);
    await this.say(
      chat.id,
      enabled ? "Подписка включена. Буду присылать новые новости." : "Подписка выключена.",
      [
        {
          text: enabled ? "Отписаться" : "Подписаться снова",
          callback_data: enabled ? "unsubscribe" : "subscribe",
        },
        { text: "Последняя новость", callback_data: "latest" },
      ],
    );
  }

  private async role(chat: TelegramChat, userId: string): Promise<Role> {
    const member = await this.member(chat.id, userId);
    const status = stringValue(member, "status");
    if (!isMember(member)) {
      if (member !== null) {
        this.store.setDelegate(chat.id, userId, false);
      }
      return "none";
    }
    const adminRight =
      chat.type === "channel" ? member?.can_post_messages : member?.can_change_info;
    if (status === "creator" || (status === "administrator" && adminRight === true)) {
      return "admin";
    }
    return this.store.hasDelegate(chat.id, userId) ? "delegate" : "none";
  }

  private async member(chatId: string, userId: string): Promise<Record<string, unknown> | null> {
    return record(
      await this.request("getChatMember", { chat_id: chatId, user_id: Number(userId) }),
      "result",
    );
  }

  private async delegate(
    chat: TelegramChat,
    role: Role,
    granted: boolean,
    message: unknown,
  ): Promise<void> {
    const user = record(record(message, "reply_to_message"), "from");
    const target = idValue(user, "id");
    if (role !== "admin" || target === null || user?.is_bot === true) {
      await this.say(
        chat.id,
        "Администратор может выдать или отозвать доступ командой /grant или /revoke в ответ на сообщение участника.",
      );
      return;
    }
    await this.changeDelegate(chat, target, granted, chat.id);
  }

  private async changeDelegate(
    chat: TelegramChat,
    target: string,
    granted: boolean,
    destination: string,
  ): Promise<void> {
    if (granted && !isMember(await this.member(chat.id, target))) {
      await this.say(destination, "Участник не найден в чате.");
      return;
    }
    this.store.setDelegate(chat.id, target, granted);
    await this.say(destination, granted ? "Доступ к фильтрам и паузе выдан." : "Доступ отозван.");
  }

  private async pickDelegate(
    chat: TelegramChat,
    { userId, destination }: { userId: string; destination: string },
    role: Role,
    granted: boolean,
  ): Promise<void> {
    if (role !== "admin") {
      await this.say(destination, "Управлять доступом участников может администратор чата.");
      return;
    }
    const [requestId] = crypto.getRandomValues(new Int32Array(1));
    this.store.setDelegateRequest(userId, chat.id, requestId, granted);
    await this.request("sendMessage", {
      chat_id: destination,
      text: granted ? "Кому выдать доступ?" : "У кого отозвать доступ?",
      reply_markup: {
        keyboard: [
          [
            {
              text: "Выбрать участника",
              request_users: { request_id: requestId, user_is_bot: false },
            },
          ],
        ],
        resize_keyboard: true,
        one_time_keyboard: true,
      },
    });
  }

  private async setEnabled(chat: TelegramChat, enabled: boolean): Promise<void> {
    this.store.saveChatFilters(chat.id, enabled, chat.filters);
    await this.say(
      chat.id,
      enabled ? "Рассылка включена для новых новостей." : "Рассылка на паузе.",
      [
        {
          text: enabled ? "Пауза рассылки" : "Включить рассылку",
          callback_data: enabled ? "chat:pause" : "chat:resume",
        },
        { text: "Настроить фильтры", callback_data: "chat:filters" },
        { text: "Последняя новость", callback_data: "chat:latest" },
      ],
    );
  }

  private async showFilters(chat: TelegramChat): Promise<void> {
    const bot = record(await this.request("getMe", {}), "result");
    const username = stringValue(bot, "username");
    if (username !== null && /^\w+$/u.test(username)) {
      await this.request("sendMessage", {
        chat_id: chat.id,
        text: "Настройте фильтры в личке с ботом.",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Открыть настройки",
                url: `https://t.me/${username}?start=manage_${chat.id}`,
              },
            ],
          ],
        },
      });
    }
  }

  private async filterHelp(chat: TelegramChat, destination: string): Promise<void> {
    await this.say(
      destination,
      `Фильтры · ${chat.title ?? chat.username ?? "Чат"}\n/include слова через запятую\n/exclude слова через запятую\n/sources все или кафедра\nКоманда без слов очищает соответствующий список.\n\nДоступ участников · /grant и /revoke`,
    );
  }

  private async filter(
    chat: TelegramChat,
    action: "include" | "exclude" | "sources",
    argument: string,
    destination: string,
  ): Promise<void> {
    const values = argument
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, 20);
    const filters = { ...chat.filters };
    match(action)
      .with("include", () => {
        filters.includeKeywords = values;
      })
      .with("exclude", () => {
        filters.excludeKeywords = values;
      })
      .with("sources", () => {
        filters.sources = argument.toLowerCase() === "кафедра" ? ["department"] : [];
      })
      .exhaustive();
    this.store.saveChatFilters(chat.id, chat.enabled, filters);
    await this.say(destination, "Фильтры сохранены.");
  }

  private async latest(chat: TelegramChat, destination: string): Promise<void> {
    const news = this.store.latestMatchingNews(
      chat.type === "private" ? defaultNewsFilters : chat.filters,
    );
    const text =
      chat.block !== null
        ? "Отправка в этот чат заблокирована."
        : news === null
          ? "Подходящих новостей пока нет."
          : formatNews(news);
    await this.say(destination, text);
  }

  private async say(chatId: string, text: string, buttons: Button[] = []): Promise<void> {
    await this.request("sendMessage", {
      chat_id: chatId,
      text,
      reply_markup: { inline_keyboard: buttons.map((button) => [button]) },
    });
  }
}
