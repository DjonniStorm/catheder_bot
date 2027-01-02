import type { AnnouncementPartKind } from "./announcements";

export * from "./announcements";

export interface News {
  id: number;
  url: string;
  title: string;
  text: string;
  publishedAt: string | null;
}

export interface CatalogNews extends News {
  sourceId: "department";
}

export interface NewsSourceSummary {
  id: "department";
  name: string;
  url: string;
  botIds: string[];
  poll: PollState;
  intervalMinutes: number | null;
}

export interface NewsDistribution {
  deliveries: number;
  excluded: { chat: string; reason: string }[];
}

export type DeliveryState = "pending" | "sending" | "sent" | "failed" | "uncertain" | "cancelled";

export interface QueueJob extends Omit<News, "text"> {
  chatId: string | null;
  chatTitle?: string | null;
  destination?: string | null;
  state: DeliveryState;
  attempts: number;
  retryAt: number;
  messageId: number | null;
  error: string | null;
  announcement?: {
    id: number;
    position: number;
    kind: AnnouncementPartKind;
    fileCount: number;
  } | null;
}

export interface QueueSummary {
  id: string;
  name: string;
  waiting: number;
  failed: number;
  uncertain: number;
}

export interface NotificationAdmin {
  id: string;
  name: string;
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
  richNews: boolean;
}

export interface BotProfile {
  id: string;
  name: string;
  active: boolean;
  hidden: boolean;
  notifiesAdmins: boolean;
}

export interface PanelBot extends BotProfile {
  hasToken: boolean;
}

export type TelegramChatType = "private" | "group" | "supergroup" | "channel";
export type TelegramChatStatus = "active" | "left" | "kicked";

export interface NewsFilters {
  categories: string[];
  includeKeywords: string[];
  excludeKeywords: string[];
  sources: string[];
  minImportance: "any" | "important" | "critical";
}

export interface TelegramChat {
  id: string;
  type: TelegramChatType;
  title: string | null;
  username: string | null;
  status: TelegramChatStatus;
  canSend: boolean;
  memberCount: number | null;
  updatedAt: string;
  enabled: boolean;
  filters: NewsFilters;
  block: "bot" | "global" | null;
  delegateCount: number;
}

export const isPublicationTarget = (
  chat: Pick<TelegramChat, "type" | "status" | "canSend" | "block">,
): boolean =>
  chat.type !== "private" && chat.status === "active" && chat.canSend && chat.block === null;

export interface TelegramUser {
  id: string;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  languageCode: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface TelegramEvent {
  updateId: number;
  type: string;
  chatId: string | null;
  userId: string | null;
  receivedAt: string;
}
