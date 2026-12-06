# openTelegramGPT

Read Telegram messages, send text, and reply to a specific message from a local chat in ChatGPT Desktop. The plugin connects through the Model Context Protocol (MCP) and acts as your Telegram bot. You choose the chats it can access.

## Connect your bot

1. Install Bun and the Codex CLI. ChatGPT Desktop needs to be able to launch `bun` from its PATH. [Bun installation](https://bun.com/docs/installation) · [Codex CLI](https://developers.openai.com/codex/cli/)
2. Create a dedicated bot using `/newbot` in Telegram’s BotFather. Open the new bot’s private chat and press **Start**. For a group, add the bot and send `/start@YourBotUsername` there. [BotFather](https://t.me/BotFather)
3. From a checkout of this repository, run the following commands.

   ```sh
   bun install --frozen-lockfile
   bun run build
   bun run setup
   codex plugin marketplace add .
   ```

4. During setup, enter the BotFather token at the hidden terminal prompt. Choose the numeric chat IDs you recognize and confirm. Enter the token on your computer only.
5. Restart ChatGPT Desktop. In Work mode or Codex, open **Plugins**, choose the **openTelegramGPT** marketplace, and install **openTelegramGPT**. Start a local chat and select the plugin with `@`. [OpenAI local plugin installation](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)

## Try it

Send “Can you join at 3?” to the bot in Telegram. With one chat configured, you can then ask ChatGPT the following.

- “Read my latest five Telegram messages.”
- “Reply to ‘Can you join at 3?’ with ‘Yes, see you then.’”
- “Send a new Telegram message saying ‘I’m on my way.’”

With multiple chats configured, include the chat ID in the request. A successful send or reply returns Telegram’s message ID. If Telegram cannot find a reply target, the tool reports an error.

## What appears in history

Each read fetches pending bot updates, saves messages from the selected chats in SQLite, and returns the newest messages first. It also includes messages the plugin sent. Reads return text, captions, or a media type. A read while Telegram is unavailable returns cached history with a warning.

The first read starts with Telegram’s pending updates. Telegram holds uncollected updates for up to 24 hours, so long gaps between reads can leave gaps in local history. Group privacy mode limits which messages Telegram delivers to a bot. Use a dedicated bot because polling shares a single update queue and conflicts with an active webhook. [Telegram Bot API](https://core.telegram.org/bots/api#getting-updates) · [Telegram bot privacy](https://core.telegram.org/bots/faq#what-messages-will-my-bot-get)

## Tools

| Tool | Arguments | Result |
| --- | --- | --- |
| `read_messages` | `chat_id`, optional `limit` (1–100, default 20), optional `before_message_id` | Messages, an exclusive cursor for the next older page, and a pending-updates indicator |
| `send_message` | `chat_id`, `text` | Confirmed outgoing message |
| `reply_to_message` | `chat_id`, `message_id`, `text` | Confirmed reply linked to the original message in that chat |

`chat_id` is a decimal string and can be omitted when exactly one chat is configured. If `more_pending` is true, repeat the read to collect the next batch of updates. A null value means the update check failed. Pass `next_before_message_id` as `before_message_id` to page through older saved messages.

## Local configuration

`bun run setup` saves the token and selected chat IDs in `~/.config/openTelegramGPT/config.json`. The same directory holds a separate SQLite database for each bot. Message text and the token are stored locally in plaintext under your OS account permissions. Messages returned by a tool are shared with the active ChatGPT conversation.

To change chats or rotate the token, rerun setup and restart the plugin. For a headless configuration, set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_IDS` (comma-separated) in the MCP process environment. Set `OPENTELEGRAMGPT_HOME` to choose another private directory.

## Development

```sh
bun run typecheck
bun run test
bun run build
```

The tests use temporary databases and a simulated Telegram API. The build produces the self-contained MCP entry point in `plugins/open-telegram-gpt/dist/server.js`. Run the build before installing the local marketplace from a fresh checkout.
