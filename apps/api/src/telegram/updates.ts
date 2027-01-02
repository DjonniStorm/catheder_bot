import { match } from "ts-pattern";

import type { TelegramChatType } from "@catheder/shared";

import type { Store } from "../store";

type RecordValue = Record<string, unknown>;

const UPDATE_FIELDS = [
  "message",
  "edited_message",
  "channel_post",
  "edited_channel_post",
  "my_chat_member",
  "chat_member",
  "chat_join_request",
] as const;
const USER_UPDATE_FIELDS = [
  ...UPDATE_FIELDS,
  "callback_query",
  "inline_query",
  "poll_answer",
] as const;

export const isRecord = (value: unknown): value is RecordValue =>
  typeof value === "object" && value !== null;

export const record = (value: unknown, key: string): RecordValue | null => {
  if (!isRecord(value) || !isRecord(value[key])) {
    return null;
  }
  return value[key];
};

export const stringValue = (value: unknown, key: string): string | null => {
  const found = isRecord(value) ? value[key] : null;
  return typeof found === "string" ? found : null;
};

export const idValue = (value: unknown, key: string): string | null => {
  const found = isRecord(value) ? value[key] : null;
  return typeof found === "number" || typeof found === "string" ? String(found) : null;
};

const chatType = (value: unknown): TelegramChatType | null => {
  const type = stringValue(value, "type");
  return type === "private" || type === "group" || type === "supergroup" || type === "channel"
    ? type
    : null;
};

const extractChat = (update: RecordValue): RecordValue | null => {
  for (const key of UPDATE_FIELDS) {
    const parent = record(update, key);
    const chat = parent === null ? null : record(parent, "chat");
    if (chat !== null) {
      return chat;
    }
  }
  return null;
};

const extractUser = (update: RecordValue): RecordValue | null => {
  for (const key of USER_UPDATE_FIELDS) {
    const parent = record(update, key);
    const user = parent === null ? null : record(parent, "from");
    if (user !== null) {
      return user;
    }
  }
  return null;
};

const updateType = (update: RecordValue): string =>
  USER_UPDATE_FIELDS.find((key) => key in update) ?? "unknown";

const memberStatus = (status: string | null): "active" | "left" | "kicked" =>
  status === "kicked" ? "kicked" : status === "left" ? "left" : "active";

const canSendMessages = (
  type: TelegramChatType,
  status: string | null,
  rights: RecordValue | null,
): boolean => {
  if (type === "channel") {
    return (
      status === "creator" || (status === "administrator" && rights?.can_post_messages === true)
    );
  }
  return match(status)
    .with("creator", "administrator", "member", () => true)
    .with("restricted", () => rights?.is_member === true && rights.can_send_messages === true)
    .otherwise(() => false);
};

export class TelegramUpdateService {
  constructor(private readonly store: Store) {}

  handle(value: unknown): boolean {
    if (!isRecord(value) || typeof value.update_id !== "number") {
      return false;
    }
    const chat = extractChat(value);
    const user = extractUser(value);
    const chatId = idValue(chat, "id");
    const userId = idValue(user, "id");
    const accepted = this.store.saveTelegramEvent({
      updateId: value.update_id,
      type: updateType(value),
      chatId,
      userId,
      receivedAt: new Date().toISOString(),
    });
    if (!accepted) {
      return false;
    }
    this.saveChat(value, chat, chatId);
    this.saveUser(user, userId);
    this.revokeDepartedDelegate(value, chatId);
    return true;
  }

  private revokeDepartedDelegate(value: RecordValue, chatId: string | null): void {
    const membership = record(record(value, "chat_member"), "new_chat_member");
    const memberId = idValue(record(membership, "user"), "id");
    const status = stringValue(membership, "status");
    if (
      chatId !== null &&
      memberId !== null &&
      (status === "left" ||
        status === "kicked" ||
        (status === "restricted" && membership?.is_member === false))
    ) {
      this.store.setDelegate(chatId, memberId, false);
    }
  }

  private saveChat(update: RecordValue, chat: RecordValue | null, chatId: string | null): void {
    if (chat === null || chatId === null) {
      return;
    }
    const type = chatType(chat);
    if (type === null) {
      return;
    }
    const member = record(update, "my_chat_member");
    const rights = record(member, "new_chat_member");
    const status = stringValue(rights, "status");
    this.store.saveChat(
      {
        id: chatId,
        type,
        title: stringValue(chat, "title") ?? stringValue(chat, "first_name"),
        username: stringValue(chat, "username"),
        status: memberStatus(status),
        canSend: status === null ? type === "private" : canSendMessages(type, status, rights),
        memberCount: null,
      },
      rights !== null,
    );
  }

  private saveUser(user: RecordValue | null, userId: string | null): void {
    if (user === null || userId === null) {
      return;
    }
    this.store.saveUser({
      id: userId,
      username: stringValue(user, "username"),
      firstName: stringValue(user, "first_name"),
      lastName: stringValue(user, "last_name"),
      languageCode: stringValue(user, "language_code"),
    });
  }
}
