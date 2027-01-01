import {
  createTable,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
} from "@tanstack/table-core";

import type { QueueJob } from "@catheder/shared";

const pageSize = 10;

export const queueRecipient = (job: QueueJob): string =>
  job.chatTitle ?? job.chatId ?? "Основной канал";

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
  jobs: QueueJob[];
}

export class QueueTable {
  private readonly table = createTable<QueueJob>({
    data: [],
    columns: [
      { accessorKey: "title", filterFn: "includesString" },
      { id: "recipient", accessorFn: queueRecipient, filterFn: "includesString" },
      { accessorKey: "state", filterFn: "equalsString" },
    ],
    state: {},
    onStateChange: () => undefined,
    renderFallbackValue: null,
    autoResetPageIndex: false,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  view(data: QueueJob[], filters: QueueFilters, requestedPage: number): QueueView {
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
      jobs: this.table.getRowModel().rows.map(({ original }) => original),
    };
  }
}
