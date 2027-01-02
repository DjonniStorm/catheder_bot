import { t } from "elysia";

import { announcementLimits, planAnnouncement, validateAnnouncement } from "@catheder/shared";

import type { AnnouncementInput } from "./store";

export const announcementBody = t.Object({
  draft: t.Object({
    requestId: t.String({ format: "uuid" }),
    title: t.String({ minLength: 1, maxLength: 160, pattern: "\\S" }),
    text: t.String({ maxLength: announcementLimits.text }),
    recipients: t.Array(t.String({ pattern: "^-\\d{1,20}$" }), {
      minItems: 1,
      maxItems: announcementLimits.chats,
    }),
    kinds: t.Array(t.Union([t.Literal("photo"), t.Literal("document")]), {
      maxItems: announcementLimits.files,
    }),
  }),
  files: t.Optional(
    t.Files({ maxItems: announcementLimits.files, maxSize: announcementLimits.document }),
  ),
});

export const prepareAnnouncement = async (
  body: typeof announcementBody.static,
): Promise<AnnouncementInput | string> => {
  const { requestId, title, text, recipients, kinds } = body.draft;
  const files = body.files ?? [];
  if (kinds.length !== files.length) {
    return "Не удалось определить типы вложений.";
  }
  const attachments = files.map((file, index) => ({
    kind: kinds[index],
    name: file.name,
    size: file.size,
  }));
  const error = validateAnnouncement(text, attachments);
  if (error !== null) {
    return error;
  }
  if (
    files.some(
      (file, index) => kinds[index] === "photo" && !["image/jpeg", "image/png"].includes(file.type),
    )
  ) {
    return "Фото должно быть в формате JPEG или PNG. Другие форматы можно отправить как файлы.";
  }
  return {
    requestId,
    title: title.trim(),
    chatIds: recipients,
    parts: planAnnouncement(text, attachments),
    files: await Promise.all(
      files.map(async (file) => ({
        name: file.name.replace(/[/\\\p{Cc}]/gu, "_").slice(0, 255) || "attachment",
        mime: file.type,
        contents: new Uint8Array(await file.arrayBuffer()),
      })),
    ),
  };
};
