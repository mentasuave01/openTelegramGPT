import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const repo = resolve(import.meta.dir, "..");
let dataDir: string;
let client: Client;

type ApiCall = { method: string; params: Record<string, unknown> };
function sendCalls(): ApiCall[] {
  const lines = readFileSync(join(dataDir, "api-calls.jsonl"), "utf8").trim().split("\n");
  return lines.map((line): ApiCall => JSON.parse(line)).filter(call => call.method === "sendMessage");
}

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "opentelegramgpt-test-"));
  client = new Client({ name: "telegram-plugin-test", version: "1.0.0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ["--no-env-file", "--preload", join(repo, "tests/mock-telegram.ts"), join(repo, "src/server.ts")],
    cwd: dataDir,
    env: {
      OPENTELEGRAMGPT_HOME: dataDir,
      TELEGRAM_BOT_TOKEN: "1234567890:example_fixture_token_for_offline_tests_only",
      TELEGRAM_CHAT_IDS: "123,-456",
    },
  }));
});

afterEach(async () => {
  try {
    await client.close();
  } finally {
    rmSync(dataDir, { force: true, recursive: true });
  }
});

describe("Telegram plugin over MCP stdio", () => {
  test("discovers the three tools with read and write annotations", async () => {
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name).sort()).toEqual(["read_messages", "reply_to_message", "send_message"]);
    expect(tools.find(tool => tool.name === "read_messages")?.annotations?.readOnlyHint).toBe(true);
    for (const name of ["send_message", "reply_to_message"]) {
      expect(tools.find(tool => tool.name === name)?.annotations?.readOnlyHint).not.toBe(true);
    }
  });

  test("reads pages newest first and isolates chats with matching message IDs", async () => {
    const first = await client.callTool({ name: "read_messages", arguments: { chat_id: "123", limit: 2 } });
    expect(first.isError).not.toBe(true);
    expect(first.structuredContent).toMatchObject({
      messages: [
        { chat_id: "123", message_id: 9, direction: "inbound", text: "Third note" },
        { chat_id: "123", message_id: 8, direction: "inbound", text: "Second note" },
      ],
      next_before_message_id: 8,
    });
    const second = await client.callTool({
      name: "read_messages", arguments: { chat_id: "123", limit: 2, before_message_id: 8 },
    });
    expect(second.structuredContent).toMatchObject({
      messages: [{ message_id: 7, text: "First note" }], next_before_message_id: null,
    });
    const other = await client.callTool({ name: "read_messages", arguments: { chat_id: "-456" } });
    expect(other.structuredContent).toMatchObject({
      messages: [{ chat_id: "-456", message_id: 9, text: "Crew-only note" }],
    });
  });

  test("sends as the bot and replies in the selected chat", async () => {
    const sent = await client.callTool({ name: "send_message", arguments: { chat_id: "-456", text: "Checking in" } });
    expect(sent.isError).not.toBe(true);
    expect(sent.structuredContent).toMatchObject({ message: { chat_id: "-456", direction: "outbound", text: "Checking in" } });

    const replied = await client.callTool({
      name: "reply_to_message", arguments: { chat_id: "-456", message_id: 9, text: "On it" },
    });
    expect(replied.isError).not.toBe(true);
    expect(replied.structuredContent).toMatchObject({ message: { chat_id: "-456", direction: "outbound", text: "On it" } });
    const [newMessage, reply] = sendCalls();
    expect(newMessage.params.reply_parameters).toBeUndefined();
    expect(Number(reply.params.chat_id)).toBe(-456);
    expect(reply.params.reply_parameters).toEqual({ message_id: 9, allow_sending_without_reply: false });
    const history = await client.callTool({ name: "read_messages", arguments: { chat_id: "-456" } });
    expect(history.structuredContent).toMatchObject({
      messages: [
        { text: "On it", direction: "outbound" },
        { text: "Checking in", direction: "outbound" },
        { text: "Crew-only note", direction: "inbound" },
      ],
    });
  });

  test("rejects an unlisted chat and ambiguous default destination before delivery", async () => {
    await client.callTool({ name: "read_messages", arguments: { chat_id: "123" } });
    for (const name of ["read_messages", "send_message", "reply_to_message"]) {
      const args = name === "read_messages" ? {} : name === "send_message" ? { text: "Hi" } : { text: "Hi", message_id: 1 };
      const denied = await client.callTool({ name, arguments: { ...args, chat_id: "-999" } });
      expect(denied.isError).toBe(true);
    }
    const ambiguous = await client.callTool({ name: "send_message", arguments: { text: "Missing destination" } });
    expect(ambiguous.isError).toBe(true);
    expect(sendCalls()).toHaveLength(0);
  });

  test("rejects invalid inputs and never falls back to sending an unthreaded reply", async () => {
    const invalid = await client.callTool({ name: "send_message", arguments: { chat_id: "123", text: "  " } });
    expect(invalid.isError).toBe(true);
    const missing = await client.callTool({
      name: "reply_to_message", arguments: { chat_id: "123", message_id: 999, text: "Lost thread" },
    });
    expect(missing.isError).toBe(true);
    expect(missing.content).toEqual([expect.objectContaining({ type: "text", text: expect.any(String) })]);
    const attempts = sendCalls();
    expect(attempts).toHaveLength(1);
    expect(attempts[0].params.reply_parameters).toEqual({ message_id: 999, allow_sending_without_reply: false });
  });
});
