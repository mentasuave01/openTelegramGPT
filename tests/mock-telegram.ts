import { appendFileSync } from "node:fs";
import { join } from "node:path";

// Loaded only in the subprocess started by plugin.test.ts. Every HTTP request
// is handled here so the integration test can run offline.
const apiBase = `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/`;
const callLog = join(process.env.OPENTELEGRAMGPT_HOME!, "api-calls.jsonl");
const date = 1796500000;
const bot = { id: 1234567890, is_bot: true, username: "fixture_bot", first_name: "Fixture" };
const from = { id: 101, is_bot: false, first_name: "River" };
const privateChat = { id: 123, type: "private", first_name: "River" };
const group = { id: -456, type: "supergroup", title: "Crew" };
const updates = [
  { update_id: 1, message: { message_id: 7, date, chat: privateChat, from, text: "First note" } },
  { update_id: 2, message: { message_id: 8, date, chat: privateChat, from, text: "Second note" } },
  { update_id: 3, message: { message_id: 9, date, chat: privateChat, from, text: "Third note" } },
  { update_id: 4, message: { message_id: 9, date, chat: group, from, text: "Crew-only note" } },
  { update_id: 5, message: { message_id: 1, date, chat: { ...group, id: -999 }, from, text: "Outside the allowlist" } },
];
let nextMessageId = 50;

type Params = {
  offset?: number;
  chat_id?: string | number;
  text?: string;
  reply_parameters?: { message_id: number; allow_sending_without_reply?: boolean };
};

Object.defineProperty(globalThis, "fetch", {
  value: async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (!request.url.startsWith(apiBase) || request.method !== "POST") {
      throw new Error("Unexpected request from plugin test");
    }
    const method = request.url.slice(apiBase.length);
    const params = await request.json() as Params;
    appendFileSync(callLog, JSON.stringify({ method, params }) + "\n");
    const success = (result: unknown) => Response.json({ ok: true, result });
    if (method === "getMe") return success(bot);
    if (method === "getUpdates") {
      return success(updates.filter(update => update.update_id >= (params.offset ?? 0)));
    }
    if (method !== "sendMessage") throw new Error("Unimplemented Telegram method: " + method);
    const chat = Number(params.chat_id) === group.id ? group : privateChat;
    const reply = params.reply_parameters;
    const target = updates.find(({ message }) =>
      message.chat.id === chat.id && message.message_id === reply?.message_id);
    if (reply && !target && !reply.allow_sending_without_reply) {
      return Response.json({
        ok: false, error_code: 400, description: "Bad Request: message to be replied not found",
      }, { status: 400 });
    }
    return success({
      chat, date, message_id: nextMessageId++, from: bot,
      text: params.text, reply_to_message: target?.message,
    });
  },
});
