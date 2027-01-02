import {
  createTable,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
} from "@tanstack/table-core";

import type { QueueJob } from "@catheder/shared";

const pageSize = 10;

export const queueRecipient = (job: QueueJob): string =>
  job.chatTitle ?? (job.chatId === null ? "Основной канал" : "Чат без названия");

export const deliveryLabels: Record<QueueJob["state"], string> = {
  pending: "Ожидает",
  sending: "Отправляется",
  sent: "Доставлено",
  failed: "Ошибка",
  uncertain: "Не подтверждено",
  cancelled: "Отменено",
};

export const isHistory = ({ state }: QueueJob): boolean =>
  state === "sent" || state === "cancelled";

export interface Publication {
  id: number;
  title: string;
  jobs: QueueJob[];
}

export const groupPublications = (jobs: QueueJob[]): Publication[] => {
  const grouped = new Map<number, Publication>();
  for (const job of jobs) {
    const publication = grouped.get(job.id);
    if (publication === undefined) {
      grouped.set(job.id, { id: job.id, title: job.title, jobs: [job] });
    } else {
      publication.jobs.push(job);
    }
  }
  return [...grouped.values()];
};

export interface QueueFilters {
  title: string;
  recipient: string;
  status: QueueJob["state"] | "";
}

interface QueueView {
  count: number;
  page: number;
  pageCount: number;
  first: number;
  last: number;
  publications: Publication[];
}

export class QueueTable {
  private readonly table = createTable<Publication>({
    data: [],
    columns: [
      { accessorKey: "title", filterFn: "includesString" },
      {
        id: "recipient",
        accessorFn: ({ jobs }) => jobs.map(queueRecipient).join("\n"),
        filterFn: "includesString",
      },
      {
        id: "state",
        accessorFn: ({ jobs }) => jobs.map(({ state }) => state),
        filterFn: "arrIncludes",
      },
    ],
    state: {},
    onStateChange: () => undefined,
    renderFallbackValue: null,
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  view(data: Publication[], filters: QueueFilters, requestedPage: number): QueueView {
    const columnFilters = [
      { id: "title", value: filters.title.trim() },
      { id: "recipient", value: filters.recipient.trim() },
      { id: "state", value: filters.status },
    ].filter(({ value }) => value !== "");
    this.table.setOptions((options) => ({ ...options, data, state: { columnFilters } }));
    const count = this.table.getFilteredRowModel().rows.length;
    const pageCount = Math.max(1, Math.ceil(count / pageSize));
    const page = Math.min(requestedPage, pageCount - 1);
    this.table.setOptions((options) => ({
      ...options,
      state: { columnFilters, pagination: { pageIndex: page, pageSize } },
    }));
    return {
      count,
      page,
      pageCount,
      first: count === 0 ? 0 : page * pageSize + 1,
      last: Math.min((page + 1) * pageSize, count),
      publications: this.table.getRowModel().rows.map(({ original }) => original),
    };
  }
}
