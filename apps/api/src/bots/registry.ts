import type { BotProfile, News, NotificationAdmin, PanelBot, QueueSummary } from "@catheder/shared";

import type { Store } from "../store";
import type { SendMessage } from "../telegram/delivery";

export const defaultBotId = "default";

interface NotificationReport {
  sent: number;
  failed: number;
}

interface BotUpdate {
  name?: string;
  active?: boolean;
  hidden?: boolean;
  notifiesAdmins?: boolean;
}

export class BotRegistry {
  private readonly stores = new Map<string, Store>();
  private readonly disabling = new Set<string>();

  constructor(
    private readonly primary: Store,
    private readonly openStore: (id: string) => Store,
  ) {
    this.stores.set(defaultBotId, primary);
  }

  list(): PanelBot[] {
    return this.primary.botProfiles().map((bot) => ({
      ...bot,
      hasToken: this.storeFor(bot).getSettings().token !== "",
    }));
  }

  get(id: string): { profile: BotProfile; store: Store } | null {
    const profile = this.primary.botProfiles().find((item) => item.id === id);
    return profile === undefined ? null : { profile, store: this.storeFor(profile) };
  }

  active(): { id: string; store: Store }[] {
    return this.primary
      .botProfiles()
      .filter((bot) => bot.active)
      .map((bot) => ({
        id: bot.id,
        store: this.storeFor(bot),
      }));
  }

  queueSummary(): QueueSummary[] {
    return this.primary.botProfiles().map((bot) => ({
      id: bot.id,
      name: bot.name,
      ...this.storeFor(bot).queueCounts(),
    }));
  }

  notificationBot(): { id: string; store: Store } | null {
    const bot = this.primary
      .botProfiles()
      .find(({ active, notifiesAdmins }) => active && notifiesAdmins);
    return bot === undefined ? null : { id: bot.id, store: this.storeFor(bot) };
  }

  bindAdmin(id: string, code: string, admin: NotificationAdmin): boolean {
    return this.notificationBot()?.id === id && this.primary.bindNotificationAdmin(id, code, admin);
  }

  async notifyUncertain(send: SendMessage): Promise<void> {
    const notifier = this.notificationBot();
    const recipients = this.primary.notificationAdmins();
    if (notifier === null || recipients.length === 0) {
      return;
    }
    const settings = notifier.store.getSettings();
    if (settings.token === "") {
      return;
    }
    for (const { id } of recipients) {
      if (notifier.store.chatBlock(id) === null) {
        await this.notifyAdmin(settings, id, send);
      }
    }
  }

  private async notifyAdmin(
    settings: ReturnType<Store["getSettings"]>,
    id: string,
    send: SendMessage,
  ): Promise<void> {
    for (const bot of this.primary.botProfiles()) {
      const store = this.storeFor(bot);
      for (const job of store.unreportedDeliveries(id)) {
        if (store.reserveDeliveryAlert(job, id)) {
          const chat = job.chatTitle ?? job.destination ?? "Основной канал";
          const message = `Доставка не подтверждена. Проверьте, появилось ли сообщение.\n\nБот: ${bot.name}\nЧат: ${chat}\nПубликация: ${job.title}`;
          await send({ ...settings, chatId: id }, message).catch(() => undefined);
        }
      }
    }
  }

  create(name: string): PanelBot {
    const id = crypto.randomUUID();
    this.primary.addBotProfile(id, name);
    return { id, name, active: true, hidden: false, notifiesAdmins: false, hasToken: false };
  }

  receive(news: News, archive = false): boolean {
    const subscribers = new Set(this.primary.sourceBotIds());
    const active = this.primary
      .botProfiles()
      .filter((bot) => bot.active && subscribers.has(bot.id));
    const inserted = this.primary.ingestCatalog(news, {
      archive,
      deliver: active.some(({ id }) => id === defaultBotId),
      fanout: active.filter(({ id }) => id !== defaultBotId).map(({ id }) => id),
    });
    this.flushFanout();
    return inserted;
  }

  flushFanout(): void {
    for (const { botId, ...news } of this.primary.pendingFanout()) {
      const bot = this.get(botId);
      if (bot?.profile.active === true) {
        bot.store.receive(news);
      }
      this.primary.finishFanout(news.id, botId);
    }
  }

  tokenInUse(botId: string, token: string): boolean {
    const telegramId = token.split(":")[0];
    return (
      token !== "" &&
      this.primary
        .botProfiles()
        .some(
          (bot) =>
            bot.id !== botId && this.storeFor(bot).getSettings().token.split(":")[0] === telegramId,
        )
    );
  }

  async update(
    id: string,
    patch: BotUpdate,
    send: SendMessage,
  ): Promise<
    | {
        bot: PanelBot;
        notifications: NotificationReport;
      }
    | "busy"
    | null
  > {
    if (this.disabling.has(id)) {
      return "busy";
    }
    const selected = this.get(id);
    if (selected === null) {
      return null;
    }
    const { profile, store } = selected;
    const next = { ...profile, ...patch };
    const settings = store.getSettings();
    this.primary.updateBotProfile(next);
    const notifications =
      profile.active && !next.active ? await this.stopBot(id, store, send) : { sent: 0, failed: 0 };
    return { bot: { ...next, hasToken: settings.token !== "" }, notifications };
  }

  private async stopBot(id: string, store: Store, send: SendMessage): Promise<NotificationReport> {
    this.disabling.add(id);
    try {
      return await this.notifyStopped(store, send);
    } finally {
      this.disabling.delete(id);
    }
  }

  close(): void {
    for (const store of this.stores.values()) {
      if (store !== this.primary) {
        store.close();
      }
    }
  }

  private storeFor(bot: BotProfile): Store {
    const existing = this.stores.get(bot.id);
    if (existing !== undefined) {
      return existing;
    }
    const store = this.openStore(bot.id);
    store.useGlobalBlocks(() => this.primary.blockedChats(true));
    store.useSharedCatalog((filters) =>
      this.primary.sourceBotIds().includes(bot.id)
        ? this.primary.latestMatchingNews(filters)
        : null,
    );
    store.recover();
    this.stores.set(bot.id, store);
    return store;
  }

  private async notifyStopped(store: Store, send: SendMessage): Promise<NotificationReport> {
    store.stopPendingDeliveries();
    const settings = store.getSettings();
    const report = { sent: 0, failed: 0 };
    const chats = store
      .listChats()
      .filter((chat) => chat.enabled && chat.status === "active" && chat.block === null);
    for (const chat of chats) {
      if (!chat.canSend || settings.token === "") {
        report.failed += 1;
        continue;
      }
      const result = await send(
        { ...settings, chatId: chat.id },
        "Бот отключён. Новые новости пока не будут приходить в этот чат.",
      ).catch(() => null);
      if (result?.kind === "sent") {
        report.sent += 1;
      } else {
        report.failed += 1;
      }
    }
    return report;
  }
}
