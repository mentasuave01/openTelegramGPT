# Unofficial Telegram Assistant

**openTelegramGPT** lets you find personal Telegram chats, read their existing history, draft a response in ChatGPT, and send it as yourself. It uses the Telegram user API (MTProto). Bun runs on the workspace host or on your computer for the desktop edition.

## Install inside a ChatGPT workspace

Once your administrator has hosted and shared the plugin and your Telegram account is enrolled, open **Plugins** in ChatGPT. Install **Unofficial Telegram Assistant** from the workspace directory or invitation link, then choose **Connect** and sign in with your own workspace identity. Select the plugin with `@` in a new chat. Hosted users can use ChatGPT on the web without installing Bun or the Codex CLI.

Each user has a separate Telegram session. The current release responds to requests in ChatGPT. Administrators can find the hosting, enrollment and sharing steps in the [workspace setup guide](docs/workspace.md).

## Connect on ChatGPT Desktop

1. Install Bun and the Codex CLI. The ChatGPT desktop app needs `bun` on its PATH. [Bun installation](https://bun.com/docs/installation) · [Codex CLI](https://developers.openai.com/codex/cli/)
2. Sign in at **my.telegram.org** and open **API development tools** to obtain your own API ID and API hash. [Telegram application setup](https://core.telegram.org/api/obtaining_api_id)
3. Run these commands from the repository checkout.

   ```sh
   bun install --frozen-lockfile
   bun run build
   bun run setup
   codex plugin marketplace add .
   ```

4. In the local setup terminal, enter the API ID, API hash, your phone number, the login code Telegram sends, and your two-step verification password if enabled. Keep the credentials in that terminal. Setup saves the resulting login session on this computer.
5. Restart ChatGPT Desktop, open **Plugins** in Work mode or Codex, and select the **Unofficial Telegram Assistant** marketplace. Install the plugin of the same name. Start a local chat and select the plugin with `@`. [Desktop plugin installation](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)

**Upgrading from the bot version?** Update your checkout, install dependencies, rebuild, and run setup to create a personal session. Refresh the local marketplace and reinstall the updated plugin if the desktop app still lists only three tools. The personal session uses a separate account file. Previous bot settings and databases stay on disk.

## Try it

- “Find my chat with Alex, including archived chats.”
- “Read the last five messages in that conversation and draft an answer about Friday.”
- “Reply to Alex’s question about lunch with ‘Yes, noon works for me.’”
- “Send ‘Testing my connection’ to my Saved Messages.”

`list_chats` returns matching chat names, IDs, and unread counts. `read_messages` retrieves one chat newest first, including messages from before setup. Both support pagination. `send_message` and `reply_to_message` require a destination. A reply also requires the original message ID. Telegram enforces the account’s posting permissions and sender identity in each chat.

## What gets shared

The plugin fetches the requested page when you use a tool. ChatGPT receives the returned chat metadata, text, captions, or media types. Tool results can remain in the ChatGPT conversation. The service stores the Telegram session and fetches history from Telegram on each read. Opening history updates Telegram’s read receipt through the newest message shown, which can also mark earlier messages as read.

Use message content with ChatGPT only where you have permission for that specific use. Telegram’s terms restrict use of platform data for AI deployment and describe possible exceptions based on explicit, ongoing consent from each relevant user for particular content in a particular context. Signing in establishes your account identity. [Telegram content licensing terms](https://telegram.org/tos/content-licensing#large-language-models-and-ai)

The plugin supports cloud DMs, groups, channels, and Saved Messages. Existing Secret Chats are device-specific. The plugin returns metadata for protected or expiring content, and keeps Telegram service login codes out of tool results. For channels and bot chats where a sponsored message needs to be displayed, open the history in Telegram. [Secret Chats](https://telegram.org/faq#q-how-are-secret-chats-different) · [Sponsored messages](https://core.telegram.org/api/sponsored-messages)

## Desktop session storage

The local file `~/.config/openTelegramGPT/account.json` contains a reusable Telegram session and the API credentials. Someone with that file can act as the signed-in account. Setup uses owner-only permissions on Unix. Set `OPENTELEGRAMGPT_HOME` in both setup and the plugin process to choose another private directory. To revoke access, open **Settings → Devices** in Telegram and terminate the plugin session.

## Development

```sh
bun run typecheck
bun run test
bun run build
```

Tests exercise the MCP tools over stdio and the Telegram adapter with simulated account data. The build produces the plugin entry point at `plugins/open-telegram-gpt/dist/server.js`. Run the build before adding a freshly cloned local marketplace.
