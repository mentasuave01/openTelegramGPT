import type { Message } from "./store.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function senderName(message: Record<string, unknown>): string | null {
  const channel = isRecord(message.chat) && message.chat.type === "channel" ? message.chat : null;
  const sender = message.sender_chat ?? message.from ?? channel;
  if (!isRecord(sender)) return null;
  if (typeof sender.title === "string") return sender.title;
  if (typeof sender.username === "string") return "@" + sender.username;
  const fullName = [sender.first_name, sender.last_name]
    .filter((part) => typeof part === "string" && part.length > 0)
    .join(" ");
  return fullName || null;
}

const mediaTypes = [
  "animation", "audio", "document", "photo", "sticker", "video", "video_note", "voice",
  "contact", "dice", "game", "poll", "venue", "location", "story", "paid_media", "rich_message",
];

function parseMessage(value: unknown, direction: Message["direction"]): Message | null {
  if (!isRecord(value) || !isRecord(value.chat)) return null;
  const chatId = value.chat.id;
  if (!isInteger(chatId) || chatId === 0) return null;
  if (!isInteger(value.message_id) || value.message_id <= 0) return null;
  if (!isInteger(value.date) || value.date < 0) return null;
  const text = typeof value.text === "string" ? value.text : null;
  const caption = typeof value.caption === "string" ? value.caption : null;
  const contentType = text !== null ? "text" : mediaTypes.find((field) => value[field] != null) ?? "other";
  return {
    chat_id: String(chatId),
    message_id: value.message_id,
    date: value.date,
    direction,
    sender: senderName(value),
    text: text ?? caption,
    content_type: contentType,
  };
}

export function parseUpdate(input: unknown): { updateId: number; message: Message } | null {
  if (!isRecord(input) || !isInteger(input.update_id) || input.update_id < 0) return null;
  const message = parseMessage(input.message ?? input.channel_post, "inbound");
  return message && { updateId: input.update_id, message };
}

export class TelegramError extends Error {
  constructor(readonly status: number, message: string, readonly retryAfter?: number) {
    super(message);
    this.name = "TelegramError";
  }
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export class TelegramClient {
  constructor(private readonly token: string, private readonly fetcher: Fetcher = fetch) {}

  async getUpdates(offset?: number): Promise<unknown[]> {
    const result = await this.request("getUpdates", {
      offset, timeout: 1, limit: 100, allowed_updates: ["message", "channel_post"],
    });
    if (!Array.isArray(result)) throw new TelegramError(502, "Telegram returned invalid updates.");
    return result;
  }

  async getBotIdentity(): Promise<{ id: string; username: string }> {
    const bot = await this.request("getMe", {});
    if (!isRecord(bot) || !isInteger(bot.id) || typeof bot.username !== "string" || bot.is_bot !== true) {
      throw new TelegramError(502, "Telegram returned an invalid bot identity.");
    }
    return { id: String(bot.id), username: bot.username };
  }

  async discoverChats(): Promise<Map<string, string>> {
    // Omitting offset and allowed_updates leaves the queue and subscription intact.
    const updates = await this.request("getUpdates", { limit: 100, timeout: 0 });
    if (!Array.isArray(updates)) throw new TelegramError(502, "Telegram returned invalid updates.");
    const chats = new Map<string, string>();
    for (const update of updates) {
      if (!isRecord(update)) continue;
      const message = update.message ?? update.channel_post;
      if (!isRecord(message) || !isRecord(message.chat) || !isInteger(message.chat.id)) continue;
      const chat = message.chat;
      const label = chat.title ?? chat.username ?? chat.first_name ?? chat.type;
      chats.set(String(chat.id), typeof label === "string" ? label : "Telegram chat");
    }
    return chats;
  }

  async sendMessage(chatId: string, text: string, replyToMessageId?: number): Promise<Message> {
    const numericChatId = Number(chatId);
    if (!isInteger(numericChatId) || numericChatId === 0 || String(numericChatId) !== chatId) {
      throw new TelegramError(400, "Expected a numeric chat ID.");
    }
    if (typeof text !== "string" || !text.trim() || [...text].length > 4096) {
      throw new TelegramError(400, "Message text must contain 1 to 4096 characters.");
    }
    if (replyToMessageId !== undefined && (!isInteger(replyToMessageId) || replyToMessageId <= 0)) {
      throw new TelegramError(400, "Expected a positive reply message ID.");
    }
    const reply = replyToMessageId === undefined ? undefined : {
      message_id: replyToMessageId,
      allow_sending_without_reply: false,
    };
    const result = await this.request("sendMessage", { chat_id: numericChatId, text, reply_parameters: reply });
    const message = parseMessage(result, "outbound");
    if (message?.chat_id !== chatId) throw new TelegramError(502, "Telegram delivery could not be confirmed.");
    return message;
  }

  private async request(method: "sendMessage" | "getMe" | "getUpdates", params: Record<string, unknown>): Promise<unknown> {
    let response: Response;
    let envelope: unknown;
    try {
      response = await this.fetcher(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(params),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      envelope = await response.json();
    } catch {
      // Network failures can happen after Telegram accepts a message.
      const message = method === "sendMessage" ? "Telegram delivery could not be confirmed." : "Could not reach Telegram.";
      throw new TelegramError(502, message);
    }
    if (!isRecord(envelope)) throw new TelegramError(502, "Telegram returned an invalid response.");
    if (!response.ok || envelope.ok !== true) {
      const code = isInteger(envelope.error_code) ? envelope.error_code : response.status;
      if (code === 429) {
        const wait = isRecord(envelope.parameters) ? envelope.parameters.retry_after : null;
        throw new TelegramError(429, "Telegram rate limit reached.", isInteger(wait) && wait > 0 ? wait : undefined);
      }
      if (code === 401 || code === 404) throw new TelegramError(502, "Telegram rejected the bot token.");
      if (code === 409) throw new TelegramError(409, "Telegram has an active webhook or a competing update reader.");
      if (code === 400) throw new TelegramError(400, "Telegram rejected the request parameters.");
      if (code === 403) throw new TelegramError(403, "This bot cannot send to the selected chat.");
      throw new TelegramError(502, "Telegram could not complete the request.");
    }
    return envelope.result;
  }
}
