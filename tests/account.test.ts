import { expect, mock, test } from "bun:test";
import { Api, type TelegramClient, utils } from "telegram";
import { returnBigInt } from "telegram/Helpers.js";
import { PersonalAccount } from "../src/account.ts";

const group = new Api.Channel({
  id: returnBigInt("1770000987"), accessHash: returnBigInt("8214012345678901234"),
  title: "Design group", megagroup: true, date: 1, photo: new Api.ChatPhotoEmpty(),
});
const groupId = utils.getPeerId(group);
const groupPeer = new Api.PeerChannel({ channelId: group.id });
const groupInput = utils.getInputPeer(group);
const otherPeer = new Api.PeerUser({ userId: returnBigInt(22) });

function message(id: number, options: { peer?: Api.TypePeer; text?: string; protected?: boolean; replyTo?: number } = {}) {
  return new Api.Message({
    id, peerId: options.peer ?? groupPeer, date: 1730000000, message: options.text ?? "Hello",
    noforwards: options.protected, replyTo: options.replyTo && new Api.MessageReplyHeader({ replyToMsgId: options.replyTo }),
  });
}

function fixture(dialog: Api.Channel | Api.User = group) {
  const telegram = {
    connect: mock(async () => true),
    getMe: mock(async () => new Api.User({ id: returnBigInt(11), self: true })),
    iterDialogs: mock(async function* () {
      yield {
        id: returnBigInt(utils.getPeerId(dialog)), entity: dialog, inputEntity: utils.getInputPeer(dialog),
        title: utils.getDisplayName(dialog), isGroup: dialog instanceof Api.Channel,
        isUser: dialog instanceof Api.User, archived: true, unreadCount: 2,
      };
    }),
    getMessages: mock(async (_peer: Api.TypeInputPeer, _options: object): Promise<Api.Message[]> => []),
    sendMessage: mock(async (_peer: Api.TypeInputPeer, _options: object) => message(50)),
    markAsRead: mock(async (_peer: Api.TypeInputPeer, _id: number) => true),
  };
  // Only the MTProto calls exercised in these tests are replaced.
  return { telegram, account: new PersonalAccount(telegram as unknown as TelegramClient) };
}

test("a fresh session resolves the archived group's access hash and reads a page", async () => {
  const { telegram, account } = fixture();
  telegram.getMessages.mockResolvedValue([
    message(21, { text: "private text", protected: true }), message(20), message(19),
  ]);
  const page = await account.readMessages({ chat_id: groupId, limit: 2, before_message_id: 30 });
  expect(telegram.iterDialogs).toHaveBeenCalledTimes(1);
  expect(telegram.getMessages).toHaveBeenCalledWith(groupInput, { limit: 3, offsetId: 30 });
  expect(page.next_before_message_id).toBe(20);
  expect(page.messages[0]).toMatchObject({ chat_id: groupId, message_id: 21, text: null, content_type: "protected" });
  expect(page.messages[1]).toMatchObject({ text: "Hello", message_id: 20 });
  expect(telegram.markAsRead).toHaveBeenCalledWith(groupInput, 21);
});

test("a bot session cannot list account dialogs", async () => {
  const { telegram, account } = fixture();
  telegram.getMe.mockResolvedValue(new Api.User({ id: returnBigInt(11), bot: true }));
  await expect(account.listChats({ limit: 20 })).rejects.toThrow("personal Telegram account");
  expect(telegram.iterDialogs).not.toHaveBeenCalled();
});

test("a Telegram service login notification keeps the one-time code out of results", async () => {
  const service = new Api.User({ id: returnBigInt(777000), accessHash: returnBigInt(18), firstName: "Telegram" });
  const { telegram, account } = fixture(service);
  telegram.getMessages.mockResolvedValue([message(10, {
    peer: new Api.PeerUser({ userId: service.id }), text: "Login code: 56831. Do not share this code.",
  })]);
  const page = await account.readMessages({ chat_id: "777000", limit: 1 });
  expect(page.messages[0].text).toContain("[login code hidden]");
  expect(JSON.stringify(page)).not.toContain("56831");
});

test("reply refuses a matching message ID returned for the wrong chat", async () => {
  const { telegram, account } = fixture();
  telegram.getMessages.mockResolvedValue([message(7, { peer: otherPeer })]);
  await expect(account.sendMessage({ chat_id: groupId, reply_to_message_id: 7, text: "OK" }))
    .rejects.toThrow("reply target");
  expect(telegram.sendMessage).not.toHaveBeenCalled();
});

test("replies preserve literal formatting and verify Telegram's reply header without resending", async () => {
  const { telegram, account } = fixture();
  const text = "**literal** and [brackets]";
  telegram.getMessages.mockResolvedValueOnce([message(7)])
    .mockResolvedValueOnce([message(50, { text, replyTo: 7 })]);
  telegram.sendMessage.mockResolvedValue(message(50, { text }));
  const { message: sent } = await account.sendMessage({ chat_id: groupId, reply_to_message_id: 7, text });
  expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
  expect(telegram.sendMessage).toHaveBeenCalledWith(groupInput, {
    message: text, formattingEntities: [], replyTo: 7, linkPreview: false,
  });
  expect(sent).toMatchObject({ chat_id: groupId, message_id: 50, reply_to_message_id: 7, text });
});
