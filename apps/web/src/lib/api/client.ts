import { treaty } from "@elysiajs/eden";

import type { PanelContract } from "@catheder/panel-contract";

import { currentBotId } from "$lib/navigation";

import { HttpError, RequestRunner } from "./requests";

export const panelSessionExpired = "panel-session-expired";

export const createPanelClient = (
  origin: string,
  botId?: string,
): ReturnType<typeof treaty<PanelContract>> =>
  treaty<PanelContract>(origin, {
    fetch: { credentials: "same-origin" },
    headers: () => ({ "x-panel-request": "1", "x-panel-bot": botId ?? currentBotId() }),
    parseDate: false,
  });

interface PanelResult<T> {
  data: T | null;
  response: Response;
}

export const unwrapPanelResult = <T>(result: PanelResult<T>): T => {
  if (!result.response.ok) {
    if (result.response.status === 401) {
      window.dispatchEvent(new Event(panelSessionExpired));
    }
    throw new HttpError(result.response.status, result.response.headers.get("retry-after"));
  }
  if (result.data === null) {
    throw new Error("Missing panel response body");
  }
  return result.data;
};

export const panelRequests = new RequestRunner();
