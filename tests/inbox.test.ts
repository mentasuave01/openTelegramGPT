import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInboxSync } from "../src/inbox.ts";
import { MessageStore } from "../src/store.ts";

function update(id: number) {
  return { update_id: id, message: { chat: { id: 3 }, message_id: id, date: 100, text: "hello" } };
}

test("a stale reader cannot rewind the cursor, and a failed batch stays unacknowledged", async () => {
  const dir = mkdtempSync(join(tmpdir(), "telegram-inbox-"));
  const path = join(dir, "inbox.sqlite");
  const first = new MessageStore(path);
  const second = new MessageStore(path);
  const admin = new Database(path);
  try {
    const original = first.readCursor();
    expect(second.commitBatch(original.revision, 10, Date.now(), [])).toBe(true);
    expect(first.commitBatch(original.revision, 2, Date.now(), [])).toBe(false);

    const offsets: (number | undefined)[] = [];
    const sync = createInboxSync(first, {
      async getUpdates(offset) {
        offsets.push(offset);
        return [update(10), update(11)];
      },
    }, new Set(["3"]));
    admin.exec(`
      CREATE TRIGGER fail_second BEFORE INSERT ON messages WHEN NEW.message_id = 11
      BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END;
    `);
    await expect(sync()).rejects.toThrow("simulated write failure");
    expect(second.list("3", 10)).toEqual([]);
    expect(second.readCursor().next_offset).toBe(10);

    admin.exec("DROP TRIGGER fail_second");
    await sync();
    expect(offsets).toEqual([10, 10]);
    expect(second.readCursor().next_offset).toBe(12);
    expect(second.list("3", 10).map(m => m.message_id)).toEqual([11, 10]);
  } finally {
    admin.close();
    first.close();
    second.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an idle bot can receive a new sequence starting below the stored offset", async () => {
  const store = new MessageStore(":memory:");
  try {
    const lastWeek = Date.now() - 7 * 24 * 60 * 60 * 1000;
    store.commitBatch(0, 900, lastWeek, []);
    const offsets: (number | undefined)[] = [];
    const batches = [[], [update(3)], []];
    const sync = createInboxSync(store, {
      async getUpdates(offset) {
        offsets.push(offset);
        return batches.shift()!;
      },
    }, new Set(["3"]));
    await sync();
    expect(store.readCursor().received_at).toBe(lastWeek);
    await sync();
    await sync();
    expect(offsets).toEqual([undefined, undefined, 4]);
    expect(store.list("3", 10).map(m => m.message_id)).toEqual([3]);
  } finally {
    store.close();
  }
});
