import type { Database } from "bun:sqlite";

import type { AnnouncementPart, QueueJob, TelegramChat } from "@catheder/shared";
import { isPublicationTarget } from "@catheder/shared";

interface StoredFile {
  name: string;
  mime: string;
  contents: Uint8Array;
}

export interface AnnouncementInput {
  requestId: string;
  title: string;
  chatIds: string[];
  parts: AnnouncementPart[];
  files: StoredFile[];
}

type AnnouncementMetadata = NonNullable<QueueJob["announcement"]>;

export class Announcements {
  constructor(
    private readonly db: Database,
    private readonly chats: () => TelegramChat[],
  ) {}

  enqueue(input: AnnouncementInput): { id: number } | null {
    return this.db
      .transaction(() => {
        const previous = this.db
          .query<{ id: number }, [string]>("SELECT id FROM announcements WHERE requestId = ?")
          .get(input.requestId);
        if (previous !== null) {
          return previous;
        }
        const available = new Set(
          this.chats()
            .filter(isPublicationTarget)
            .map(({ id }) => id),
        );
        const recipients = [...new Set(input.chatIds)];
        if (recipients.length === 0 || !recipients.every((id) => available.has(id))) {
          return null;
        }
        const next =
          this.db
            .query<{ id: number }, []>(
              "SELECT COALESCE(MIN(id), 0) - 1 AS id FROM news WHERE id < 0",
            )
            .get()?.id ?? -1;
        this.db.query("INSERT INTO announcements VALUES (?, ?)").run(next, input.requestId);
        const created = new Date().toISOString();
        input.parts.forEach((part, index) => {
          this.enqueuePart(next - index, part, {
            input,
            publication: next,
            position: index + 1,
            created,
            recipients,
          });
        });
        return { id: next };
      })
      .immediate();
  }

  allMetadata(): Map<number, AnnouncementMetadata> {
    const parts = this.db
      .query<AnnouncementMetadata & { jobId: number }, []>(
        "SELECT jobId, announcementId AS id, position, kind, fileCount FROM announcement_parts",
      )
      .all();
    return new Map(parts.map(({ jobId, ...metadata }) => [jobId, metadata]));
  }

  part(jobId: number): { kind: AnnouncementMetadata["kind"]; files: StoredFile[] } | null {
    const part = this.db
      .query<Pick<AnnouncementMetadata, "kind">, [number]>(
        "SELECT kind FROM announcement_parts WHERE jobId = ?",
      )
      .get(jobId);
    if (part === null) {
      return null;
    }
    return {
      ...part,
      files: this.db
        .query<StoredFile, [number]>(
          "SELECT name, mime, contents FROM announcement_files WHERE jobId = ? ORDER BY position",
        )
        .all(jobId),
    };
  }

  private enqueuePart(
    jobId: number,
    part: AnnouncementPart,
    context: {
      input: AnnouncementInput;
      publication: number;
      position: number;
      created: string;
      recipients: string[];
    },
  ): void {
    this.db
      .query("INSERT INTO news VALUES (?, '', ?, ?, ?)")
      .run(jobId, context.input.title, part.text, context.created);
    this.db
      .query("INSERT INTO announcement_parts VALUES (?, ?, ?, ?, ?)")
      .run(jobId, context.publication, context.position, part.kind, part.files.length);
    const insertFile = this.db.query("INSERT INTO announcement_files VALUES (?, ?, ?, ?, ?)");
    part.files.forEach((index, position) => {
      const file = context.input.files[index];
      insertFile.run(jobId, position, file.name, file.mime, file.contents);
    });
    const insertJob = this.db.query(
      "INSERT INTO chat_delivery(newsId, chatId, automatic) VALUES (?, ?, 0)",
    );
    for (const recipient of context.recipients) {
      insertJob.run(jobId, recipient);
    }
  }
}
