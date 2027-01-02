export type AttachmentKind = "photo" | "document";
export type AnnouncementPartKind = "text" | AttachmentKind | "photo-album" | "document-album";

export interface AnnouncementAttachment {
  kind: AttachmentKind;
  name: string;
  size: number;
}

export interface AnnouncementPart {
  kind: AnnouncementPartKind;
  text: string;
  files: number[];
}

export const announcementLimits = {
  text: 16_000,
  photo: 10_000_000,
  document: 50_000_000,
  total: 64_000_000,
  files: 40,
  chats: 50,
} as const;

export const validateAnnouncement = (
  text: string,
  attachments: AnnouncementAttachment[],
): string | null => {
  if (text.trim() === "" && attachments.length === 0) {
    return "Добавьте текст, фото или файл.";
  }
  if (text.length > announcementLimits.text) {
    return "Текст может содержать до 16 000 символов.";
  }
  if (
    attachments.length > announcementLimits.files ||
    attachments.reduce((total, file) => total + file.size, 0) > announcementLimits.total
  ) {
    return "В одном объявлении может быть до 40 вложений общим размером до 64 МБ.";
  }
  const invalid = attachments.find(
    ({ kind, size }) => size <= 0 || size > announcementLimits[kind],
  );
  return invalid === undefined ? null : `Недопустимый размер файла «${invalid.name}».`;
};

const textParts = (text: string): AnnouncementPart[] => {
  const parts: AnnouncementPart[] = [];
  let rest = text.trim();
  while (rest.length > 0) {
    const slice = rest.slice(0, 4096).replace(/[\uD800-\uDBFF]$/u, "");
    parts.push({ kind: "text", text: slice, files: [] });
    rest = rest.slice(slice.length).trimStart();
  }
  return parts;
};

export const planAnnouncement = (
  text: string,
  attachments: AnnouncementAttachment[],
): AnnouncementPart[] => {
  const parts = textParts(text);
  let cursor = 0;
  while (cursor < attachments.length) {
    const { kind } = attachments[cursor];
    const files: number[] = [];
    while (files.length < 10 && attachments[cursor]?.kind === kind) {
      files.push(cursor);
      cursor += 1;
    }
    parts.push({ kind: files.length === 1 ? kind : `${kind}-album`, text: "", files });
  }
  return parts;
};

export const announcementPartLabels: Record<AnnouncementPartKind, string> = {
  text: "Сообщение",
  photo: "Фото",
  document: "Файл",
  "photo-album": "Альбом · фото",
  "document-album": "Альбом · файлы",
};
