# Unofficial Telegram Assistant

**openTelegramGPT** is an open-source plugin for your personal Telegram account. Ask ChatGPT to find a conversation, read its history, draft an answer, or reply as you. The desktop installer runs the Telegram client on your own computer. The project's code is available under the [MIT license](LICENSE).

## Download and connect

1. **[Download the desktop installer ZIP](https://github.com/mentasuave01/openTelegramGPT/releases/latest/download/openTelegramGPT-installer.zip)** and extract the entire folder. The same download supports macOS and Windows on Intel/AMD x64 and ARM64, plus glibc Linux for Codex CLI users. The release includes readable installation scripts and the project's source. [Release and checksum](https://github.com/mentasuave01/openTelegramGPT/releases/latest)
2. On **macOS**, open `Install.command`. On **Windows**, open `Install.cmd`. On **Linux**, run `sh install.sh` in the extracted folder. The launcher downloads a checksum-verified Bun runtime, installs the pinned dependencies for your user, and registers the plugin with your personal marketplace. You can run it again to finish setup or install a new release.
3. Choose **Yes** to connect Telegram. Get your **API ID and API hash** from **API development tools** at **my.telegram.org**. Enter them in the local installer, then enter your phone number, login code, and two-step password if Telegram requests it. [Telegram application setup](https://core.telegram.org/api/obtaining_api_id)
4. Restart **ChatGPT Desktop**, open **Plugins** in Work mode or Codex, and select the marketplace named by the installer. Click **Install** on **Unofficial Telegram Assistant**. In a new local chat, select it with `@` and try “Find my Saved Messages.” Availability depends on the desktop client and workspace settings. [Personal marketplace instructions](https://developers.openai.com/plugins/build/plugins#install-a-local-plugin-manually)

On Linux with Codex CLI, use `codex plugin list` to see the registered marketplace and install `open-telegram-gpt` from it. This GitHub release is independently distributed. The browser version of ChatGPT can use the separately hosted workspace connection described below.

## Install inside a ChatGPT workspace

Once your administrator has hosted and shared the plugin and your Telegram account is enrolled, open **Plugins** in ChatGPT. Install **Unofficial Telegram Assistant** from the workspace directory or invitation link, then choose **Connect** and sign in with your own workspace identity. Select the plugin with `@` in a new chat. Hosted users can use ChatGPT on the web without installing Bun or the Codex CLI.

Each user has a separate Telegram session. The current release responds to requests in ChatGPT. Administrators can find the hosting, enrollment and sharing steps in the [workspace setup guide](docs/workspace.md).

## Build the desktop plugin from source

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

Tests exercise the MCP tools over stdio and HTTP and the Telegram adapter with simulated account data. The build produces the source-checkout entry point at `plugins/open-telegram-gpt/dist/server.js`. Maintainers can reproduce the downloadable installer ZIP and its checksum with `bun run package:desktop` (requires Python 3). The release contains first-party code. Bun and independently downloaded dependencies are governed by their own licenses.
