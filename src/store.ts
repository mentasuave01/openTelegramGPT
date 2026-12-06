import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Message = {
  chat_id: string;
  message_id: number;
  date: number;
  direction: "inbound" | "outbound";
  sender: string | null;
  content_type: string;
  text: string | null;
};

type InboxCursor = {
  revision: number;
  next_offset: number | null;
  received_at: number | null;
};

export class MessageStore {
  private readonly db: Database;

  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS messages (
        chat_id TEXT NOT NULL,
        message_id INTEGER NOT NULL,
        date INTEGER NOT NULL,
        direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
        sender TEXT,
        content_type TEXT NOT NULL,
        text TEXT,
        PRIMARY KEY (chat_id, message_id)
      ) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS inbox_cursor (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL DEFAULT 0,
        next_offset INTEGER,
        received_at INTEGER
      );
      INSERT INTO inbox_cursor (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
    `);
  }

  save(message: Message): void {
    // A channel post can arrive as an update before sendMessage returns.
    // In either order the locally confirmed send should be marked outbound.
    this.db.query(`
      INSERT INTO messages (chat_id, message_id, date, direction, sender, content_type, text)
      VALUES ($chat_id, $message_id, $date, $direction, $sender, $content_type, $text)
      ON CONFLICT (chat_id, message_id) DO UPDATE SET
        direction = excluded.direction, date = excluded.date, sender = excluded.sender,
        content_type = excluded.content_type, text = excluded.text
      WHERE messages.direction = 'inbound' AND excluded.direction = 'outbound'
    `).run(message);
  }

  list(chatId: string, limit: number, beforeMessageId?: number): Message[] {
    return this.db.query<Message, [string, number | null, number]>(`
      SELECT chat_id, message_id, date, direction, sender, content_type, text
      FROM messages
      WHERE chat_id = ? AND message_id < COALESCE(?, 9223372036854775807)
      ORDER BY message_id DESC
      LIMIT ?
    `).all(chatId, beforeMessageId ?? null, limit);
  }

  readCursor(): InboxCursor {
    return this.db.query<InboxCursor, []>(
      "SELECT revision, next_offset, received_at FROM inbox_cursor WHERE id = 1",
    ).get()!;
  }

  commitBatch(revision: number, nextOffset: number, receivedAt: number, messages: Message[]): boolean {
    return this.db.transaction(() => {
      // Another process may have fetched this batch and moved on during our request.
      const result = this.db.query(`
        UPDATE inbox_cursor SET revision = revision + 1, next_offset = ?, received_at = ?
        WHERE id = 1 AND revision = ?
      `).run(nextOffset, receivedAt, revision);
      if (result.changes === 0) return false;
      for (const message of messages) this.save(message);
      return true;
    }).immediate();
  }

  close(): void {
    this.db.close();
  }
}
