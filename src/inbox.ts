import { type Message, type MessageStore } from "./store.ts";
import { parseUpdate, TelegramError, type TelegramClient } from "./telegram.ts";

// Telegram can randomize IDs after a week of inactivity, and the last update
// we received could already have spent up to a day in Telegram's queue.
const offsetLifetimeMs = 6 * 24 * 60 * 60 * 1000;
const pageLimit = 100;
const pagesPerRead = 3;

type SyncResult = { more_pending: boolean };

export function createInboxSync(
  store: MessageStore,
  client: Pick<TelegramClient, "getUpdates">,
  allowedChats: ReadonlySet<string>,
): () => Promise<SyncResult> {
  async function sync(): Promise<SyncResult> {
    for (let page = 0; page < pagesPerRead; page++) {
      const cursor = store.readCursor();
      const age = cursor.received_at === null ? Infinity : Date.now() - cursor.received_at;
      const offset = age >= 0 && age < offsetLifetimeMs ? cursor.next_offset ?? undefined : undefined;
      const updates = await client.getUpdates(offset);
      if (updates.length === 0) return { more_pending: false };

      let highestId = -1;
      const messages: Message[] = [];
      for (const update of updates) {
        const id = typeof update === "object" && update !== null && "update_id" in update
          ? update.update_id
          : undefined;
        if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0 || !Number.isSafeInteger(id + 1)) {
          throw new TelegramError(502, "Telegram returned an invalid update ID.");
        }
        highestId = Math.max(highestId, id);
        const parsed = parseUpdate(update);
        if (parsed && allowedChats.has(parsed.message.chat_id)) messages.push(parsed.message);
      }
      if (offset !== undefined && highestId < offset) {
        throw new TelegramError(502, "Telegram returned updates before the requested offset.");
      }

      const saved = store.commitBatch(cursor.revision, highestId + 1, Date.now(), messages);
      if (saved && updates.length < pageLimit) return { more_pending: false };
    }
    return { more_pending: true };
  }

  let active: Promise<SyncResult> | undefined;
  return () => {
    active ??= sync().finally(() => { active = undefined; });
    return active;
  };
}
