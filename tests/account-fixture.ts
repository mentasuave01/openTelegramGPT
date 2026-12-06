import { appendFileSync } from "node:fs";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { AccountError, type PersonalAccount } from "../src/account.ts";
import { createPluginServer } from "../src/server.ts";

const chats = [
  { chat_id: "123", title: "Alex", kind: "private" as const, archived: false, unread_count: 2 },
  { chat_id: "456", title: "Alex", kind: "private" as const, archived: true, unread_count: 1 },
  { chat_id: "-789", title: "Weekend plans", kind: "group" as const, archived: false, unread_count: 0 },
];

function message(chat_id: string, message_id: number, text: string, direction: "inbound" | "outbound" = "inbound", reply_to_message_id: number | null = null) {
  return { chat_id, message_id, date: 1680307200, direction, sender: direction === "outbound" ? "Me" : "Alex", text, content_type: "text", reply_to_message_id };
}

const history = [
  message("123", 9, "See you Wednesday"), message("123", 8, "How about Wednesday?"),
  message("123", 7, "Hi"), message("456", 9, "Lunch next week?"),
];
const account: Pick<PersonalAccount, "listChats" | "readMessages" | "sendMessage"> = {
  async listChats({ limit, offset = 0, query, archived }) {
    const matching = chats.filter(chat =>
      (archived === undefined || archived === chat.archived) &&
      (!query || chat.title.toLowerCase().includes(query.toLowerCase())));
    const page = matching.slice(offset, offset + limit);
    return { chats: page, next_offset: offset + limit < matching.length ? offset + limit : null };
  },
  async readMessages({ chat_id, before_message_id, limit }) {
    if (chat_id === "999") throw new Error("Sensitive diagnostic from the transport");
    const rows = history.filter(m =>
      m.chat_id === chat_id && (before_message_id === undefined || m.message_id < before_message_id));
    const messages = rows.slice(0, limit);
    return { messages, next_before_message_id: rows.length > limit ? messages[limit - 1].message_id : null };
  },
  async sendMessage(args) {
    appendFileSync(process.env.TEST_SEND_LOG!, JSON.stringify(args) + "\n");
    const { chat_id, text, reply_to_message_id } = args;
    if (!chats.some(chat => chat.chat_id === chat_id)) throw new AccountError("Unknown chat.");
    if (reply_to_message_id !== undefined && !history.some(m =>
      m.chat_id === chat_id && m.message_id === reply_to_message_id)) {
      throw new AccountError("The reply target is missing in this chat.");
    }
    const sent = message(chat_id, 100 + history.length, text, "outbound", reply_to_message_id ?? null);
    history.unshift(sent);
    return { message: sent };
  },
};

serveStdio(() => createPluginServer(account));
