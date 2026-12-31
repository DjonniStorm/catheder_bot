import { treaty } from "@elysiajs/eden";

import type { PanelContract } from "@catheder/panel-contract";

import { HttpError, RequestRunner } from "./requests";

export const createPanelClient = (origin: string): ReturnType<typeof treaty<PanelContract>> =>
  treaty<PanelContract>(origin, {
    fetch: { credentials: "same-origin" },
    headers: { "x-panel-request": "1" },
    parseDate: false,
  });

interface PanelResult<T> {
  data: T | null;
  response: Response;
}

export const unwrapPanelResult = <T>(result: PanelResult<T>): T => {
  if (!result.response.ok) {
    throw new HttpError(result.response.status, result.response.headers.get("retry-after"));
  }
  if (result.data === null) {
    throw new Error("Missing panel response body");
  }
  return result.data;
};

export const panelRequests = new RequestRunner();
