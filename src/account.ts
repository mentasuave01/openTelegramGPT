import { Api, TelegramClient, utils } from "telegram";
import { Logger, LogLevel } from "telegram/extensions/Logger";
import { StringSession } from "telegram/sessions";
import type { Dialog } from "telegram/tl/custom/dialog";
import { pluginName } from "./plugin-info.ts";

export class AccountError extends Error {}

type Chat = {
  chat_id: string;
  title: string;
  kind: "private" | "group" | "channel";
  unread_count: number;
  archived: boolean;
};

type Peer = { chat: Chat; input: Api.TypeInputPeer; mayHaveAds: boolean; protected: boolean };

function messageBelongsTo(message: Api.Message | undefined, chatId: string): message is Api.Message {
  return !!message?.peerId && utils.getPeerId(message.peerId) === chatId;
}

function formatMessage(message: Api.Message, peer: Peer) {
  const media = message.media;
  const hidden = !!(peer.protected || message.noforwards || message.ttlPeriod || (media && "ttlSeconds" in media && media.ttlSeconds));
  const contentType = media?.className.replace(/^MessageMedia/, "").toLowerCase();
  const saved = peer.input instanceof Api.InputPeerSelf;
  let text: string | null = hidden ? null : message.message || null;
  if (text && !message.out && !media && peer.chat.chat_id === "777000") {
    // Telegram defines login codes as runs of 5–7 digits, possibly separated
    // by hyphens. Preserve surrounding service notices and longer numbers.
    text = text.replace(/\d[\d-]*/g, run => {
      const length = run.replaceAll("-", "").length;
      return length >= 5 && length <= 7 ? "[login code hidden]" : run;
    });
  }
  return {
    chat_id: peer.chat.chat_id,
    message_id: message.id,
    date: message.date,
    direction: saved || message.out ? "outbound" as const : "inbound" as const,
    sender: saved ? "You" : (message.sender && utils.getDisplayName(message.sender)) || message.senderId?.toString() || null,
    text,
    content_type: hidden ? "protected" : message.action ? "service" : contentType || "text",
    reply_to_message_id: message.replyToMsgId ?? null,
  };
}

async function call<T>(operation: () => Promise<T>, fallback: string): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof AccountError) throw error;
    const rpc = error as { errorMessage?: string; seconds?: number } | null;
    if (rpc && Number.isInteger(rpc.seconds) && rpc.seconds! > 0) {
      throw new AccountError(`Telegram requested a wait of ${rpc.seconds} seconds.`);
    }
    if (/^(AUTH_KEY_UNREGISTERED|AUTH_KEY_DUPLICATED|SESSION_REVOKED|SESSION_EXPIRED)$/.test(rpc?.errorMessage ?? "")) {
      throw new AccountError("Your Telegram session is no longer authorized. Run bun run setup.");
    }
    if (/^(CHAT_WRITE_FORBIDDEN|CHAT_SEND_PLAIN_FORBIDDEN|USER_BANNED_IN_CHANNEL|CHAT_ADMIN_REQUIRED|USER_IS_BLOCKED|YOU_BLOCKED_USER)$/.test(rpc?.errorMessage ?? "")) {
      throw new AccountError("Telegram does not permit this account to send text in that chat.");
    }
    throw new AccountError(fallback);
  }
}

export class PersonalAccount {
  private self?: Promise<Api.User>;
  private peers = new Map<string, Peer>();
  private ads = new Map<string, { until: number; present: boolean }>();

  constructor(private client: TelegramClient) {}

  private identity(): Promise<Api.User> {
    this.self ??= (async () => {
      await this.client.connect();
      const me = await this.client.getMe();
      if (!me || me.bot) throw new AccountError("Sign in to your personal Telegram account with bun run setup.");
      return me;
    })().catch(error => {
      this.self = undefined;
      throw error;
    });
    return this.self;
  }

  private remember(dialog: Dialog, myId: string): Peer | undefined {
    const chatId = dialog.id?.toString();
    if (!chatId || !dialog.entity) return;
    const kind = dialog.isUser ? "private" : dialog.isGroup ? "group" : "channel";
    const peer: Peer = {
      chat: {
        chat_id: chatId, title: chatId === myId ? "Saved Messages" : dialog.title || chatId,
        kind, archived: dialog.archived, unread_count: dialog.unreadCount,
      },
      input: dialog.inputEntity,
      mayHaveAds: kind === "channel" || !!("bot" in dialog.entity && dialog.entity.bot),
      protected: !!("noforwards" in dialog.entity && dialog.entity.noforwards),
    };
    this.peers.set(chatId, peer);
    return peer;
  }

  async listChats({ limit, offset = 0, query, archived }: { limit: number; offset?: number; query?: string; archived?: boolean }) {
    return call(async () => {
      const me = await this.identity();
      const chats: Chat[] = [];
      const search = query?.trim().toLowerCase();
      let matched = 0;
      for await (const dialog of this.client.iterDialogs({ archived })) {
        const peer = this.remember(dialog, me.id.toString());
        if (!peer) continue;
        const chat = peer.chat;
        if (search && !chat.title.toLowerCase().includes(search) && chat.chat_id !== search) continue;
        if (matched++ < offset) continue;
        if (chats.length === limit) return { chats, next_offset: offset + limit };
        chats.push(chat);
      }
      return { chats, next_offset: null };
    }, "Could not list Telegram chats. Check your connection and account session.");
  }

  private async resolve(chatId: string): Promise<Peer> {
    const me = await this.identity();
    const myId = me.id.toString();
    if (chatId === "me" || chatId === myId) {
      return {
        chat: { chat_id: myId, title: "Saved Messages", kind: "private", archived: false, unread_count: 0 },
        input: new Api.InputPeerSelf(), mayHaveAds: false, protected: false,
      };
    }
    const cached = this.peers.get(chatId);
    if (cached) return cached;
    // StringSession contains an auth key, but no persistent entity access hashes.
    // Recover the input peer from the signed-in user's own dialogs after a restart.
    for await (const dialog of this.client.iterDialogs({})) {
      const peer = this.remember(dialog, myId);
      if (peer?.chat.chat_id === chatId) return peer;
    }
    throw new AccountError("Chat ID was not found in this account's cloud chats. Use list_chats to select a chat.");
  }

  private async checkSponsoredMessages(peer: Peer) {
    if (!peer.mayHaveAds) return;
    const id = peer.chat.chat_id;
    let state = this.ads.get(id);
    if (!state || state.until <= Date.now()) {
      const sponsored = await call(() => this.client.invoke(new Api.messages.GetSponsoredMessages({ peer: peer.input })),
        "Could not check for sponsored messages. Open this chat in Telegram.");
      state = { until: Date.now() + 300_000, present: "messages" in sponsored && sponsored.messages.length > 0 };
      this.ads.set(id, state);
    }
    if (state.present) throw new AccountError("This chat has a sponsored message that requires Telegram's display. Open it in Telegram to read this history.");
  }

  async readMessages({ chat_id, limit, before_message_id }: { chat_id: string; limit: number; before_message_id?: number }) {
    return call(async () => {
      const peer = await this.resolve(chat_id);
      await this.checkSponsoredMessages(peer);
      const rows = await this.client.getMessages(peer.input, { limit: limit + 1, offsetId: before_message_id });
      const page = rows.filter(row => messageBelongsTo(row, peer.chat.chat_id));
      const messages = page.slice(0, limit).map(row => formatMessage(row, peer));
      if (messages.length) await this.client.markAsRead(peer.input, messages[0].message_id);
      return {
        messages, next_before_message_id: page.length > limit ? messages[limit - 1].message_id : null,
      };
    }, "Could not read this Telegram chat. Check the connection and this account's access.");
  }

  async sendMessage({ chat_id, text, reply_to_message_id }: { chat_id: string; text: string; reply_to_message_id?: number }) {
    if (!text.trim() || [...text].length > 4096) throw new AccountError("Send 1 to 4096 characters of plain text.");
    const peer = await call(() => this.resolve(chat_id), "Could not resolve this Telegram chat.");
    if (reply_to_message_id !== undefined) {
      const [original] = await call(() => this.client.getMessages(peer.input, { ids: [reply_to_message_id] }),
        "Could not verify the reply target in this chat.");
      if (original?.id !== reply_to_message_id || !messageBelongsTo(original, peer.chat.chat_id)) {
        throw new AccountError("The reply target is missing from this chat.");
      }
    }
    return call(async () => {
      let sent = await this.client.sendMessage(peer.input, {
        message: text, replyTo: reply_to_message_id, formattingEntities: [], linkPreview: false,
      });
      if (!messageBelongsTo(sent, peer.chat.chat_id)) throw new AccountError("Telegram delivery could not be verified. Check the chat before retrying.");
      // Telegram's short success response can omit the reply header. Read back
      // the confirmed send exactly once, without resending the user's message.
      if (reply_to_message_id !== undefined && sent.replyToMsgId !== reply_to_message_id) {
        [sent] = await this.client.getMessages(peer.input, { ids: [sent.id] });
        if (!messageBelongsTo(sent, peer.chat.chat_id) || sent.replyToMsgId !== reply_to_message_id) {
          throw new AccountError("Telegram accepted the message, but the reply link could not be verified. Look in the chat before retrying.");
        }
      }
      return { message: formatMessage(sent, peer) };
    }, "Telegram delivery could not be confirmed. Check the chat before retrying.");
  }

  async close() {
    await this.client.destroy();
  }
}

export function createAccount(config: { apiId: number; apiHash: string; session: string }): PersonalAccount {
  const client = new TelegramClient(new StringSession(config.session), config.apiId, config.apiHash, {
    baseLogger: new Logger(LogLevel.NONE), requestRetries: 1, connectionRetries: 2, floodSleepThreshold: 0,
    deviceModel: pluginName,
  });
  return new PersonalAccount(client);
}
