import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

let directory: string;
let sends: string;
let client: Client;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "personal-telegram-test-"));
  sends = join(directory, "sends.jsonl");
  writeFileSync(sends, "");
  client = new Client({ name: "personal-telegram-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--no-env-file", join(import.meta.dir, "account-fixture.ts")],
    cwd: directory,
    env: { OPENTELEGRAMGPT_HOME: directory, TEST_SEND_LOG: sends },
  }));
});

afterEach(async () => {
  try {
    await client.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function call(name: string, args: Record<string, unknown>) {
  return client.callTool({ name, arguments: args });
}

function writes() {
  return readFileSync(sends, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
}

test("publishes discovery, account history and messaging tools over stdio", async () => {
  const { tools } = await client.listTools();
  expect(tools.map(tool => tool.name).sort()).toEqual(["list_chats", "read_messages", "reply_to_message", "send_message"]);
  for (const tool of tools) {
    expect(tool.annotations?.readOnlyHint).toBe(tool.name === "list_chats");
  }
});

test("finds matching chats on separate pages and identifies archived chats by ID", async () => {
  const first = await call("list_chats", { query: "ALEX", limit: 1 });
  expect(first.structuredContent).toMatchObject({
    chats: [{ chat_id: "123", title: "Alex", archived: false, unread_count: 2 }], next_offset: 1,
  });
  const second = await call("list_chats", { query: "ALEX", offset: 1, limit: 1 });
  expect(second.structuredContent).toMatchObject({
    chats: [{ chat_id: "456", title: "Alex", archived: true, unread_count: 1 }], next_offset: null,
  });
  const archived = await call("list_chats", { archived: true });
  expect(archived.structuredContent).toMatchObject({ chats: [{ chat_id: "456" }], next_offset: null });
  const noMatch = await call("list_chats", { query: "missing" });
  expect(noMatch.structuredContent).toMatchObject({ chats: [], next_offset: null });
});

test("reads existing cloud history newest first and keeps overlapping IDs in their chat", async () => {
  const first = await call("read_messages", { chat_id: "123", limit: 2 });
  expect(first.structuredContent).toMatchObject({
    messages: [{ message_id: 9, text: "See you Wednesday" }, { message_id: 8, text: "How about Wednesday?" }],
    next_before_message_id: 8,
  });
  const older = await call("read_messages", { chat_id: "123", before_message_id: 8 });
  expect(older.structuredContent).toMatchObject({ messages: [{ message_id: 7 }], next_before_message_id: null });
  const other = await call("read_messages", { chat_id: "456" });
  expect(other.structuredContent).toMatchObject({ messages: [{ message_id: 9, text: "Lunch next week?" }] });
});

test("sends exact text and threads a reply in the selected conversation", async () => {
  const sent = await call("send_message", { chat_id: "-789", text: "We’re on for lunch." });
  expect(sent.structuredContent).toMatchObject({ message: { direction: "outbound", text: "We’re on for lunch." } });
  const replied = await call("reply_to_message", { chat_id: "456", message_id: 9, text: "Sounds good." });
  expect(replied.structuredContent).toMatchObject({ message: { chat_id: "456", direction: "outbound", reply_to_message_id: 9 } });
  expect(writes()).toEqual([
    { chat_id: "-789", text: "We’re on for lunch." },
    { chat_id: "456", text: "Sounds good.", reply_to_message_id: 9 },
  ]);
});

test("requires an explicit chat and reports a missing reply without sending a standalone message", async () => {
  expect((await call("read_messages", {})).isError).toBe(true);
  expect((await call("send_message", { text: "Hi" })).isError).toBe(true);
  expect((await call("reply_to_message", { message_id: 9, text: "Hi" })).isError).toBe(true);
  expect(writes()).toEqual([]);
  const failed = await call("reply_to_message", { chat_id: "456", message_id: 8, text: "Hi" });
  expect(failed.isError).toBe(true);
  expect(failed.content).toContainEqual({ type: "text", text: "The reply target is missing in this chat." });
  expect(writes()).toEqual([{ chat_id: "456", reply_to_message_id: 8, text: "Hi" }]);
});

test("keeps unexpected transport diagnostics out of tool errors", async () => {
  const failed = await call("read_messages", { chat_id: "999" });
  expect(failed.isError).toBe(true);
  expect(JSON.stringify(failed.content)).not.toContain("Sensitive diagnostic");
});
