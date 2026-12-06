# Host the plugin for a ChatGPT workspace

Members install the plugin from their ChatGPT workspace and authorize it with your OAuth provider. The service maps that identity to the member’s separately enrolled Telegram account. An installer can then ask ChatGPT to read, draft, send, or reply. Keeping the service online makes it available for requests. Incoming Telegram messages do not trigger automatic replies in this release.

OpenAI supports private workspace invitations and workspace-directory installation on eligible plans. Its public directory excludes plugins primarily serving as unofficial third-party connectors. [Sharing a workspace plugin](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt) · [Public directory guidelines](https://developers.openai.com/plugins/plugin-guidelines#35-third-party-content-and-integrations)

## 1. Configure hosting and OAuth

Use a host with Bun, persistent private storage, outbound access to Telegram and your identity provider, and a stable HTTPS domain. Run a single service process per accounts directory so calls that use the same Telegram session are serialized. Terminate TLS at the reverse proxy and forward `/mcp` and `/.well-known/oauth-protected-resource` (including its `/mcp` variant) to the service. Configure the proxy to exclude authorization headers and request and response bodies from logs.

Configure an OAuth provider that supports authorization-code flow with PKCE, authorization server discovery and RFC 7662 access-token introspection. Register a ChatGPT OAuth client using the callback URL shown in ChatGPT. Register the MCP service as a confidential introspection client. Configure the audience to the complete public `/mcp` URL and define the `telegram` scope as permission to find chats, read messages with read receipts, and send or reply from the linked account. Limit the client to the intended workspace members. [OpenAI authentication guide](https://developers.openai.com/plugins/build/auth) · [Token introspection](https://www.rfc-editor.org/rfc/rfc7662)

| Environment setting | Value |
| --- | --- |
| `MCP_PUBLIC_ORIGIN` | Public HTTPS origin, such as `https://assistant.example.org` |
| `OAUTH_ISSUER` | Exact HTTPS issuer advertised by your provider |
| `OAUTH_INTROSPECTION_URL` | Trusted HTTPS endpoint for introspecting **access tokens** |
| `OAUTH_INTROSPECTION_CLIENT_ID` | Service credential permitted to introspect those tokens |
| `OAUTH_INTROSPECTION_CLIENT_SECRET` | Matching secret, supplied via the host’s secret store |
| `TELEGRAM_ACCOUNTS_DIR` | Absolute path to the private per-user session volume |
| `PORT`, `LISTEN_HOST` | Defaults to port `3000` on `127.0.0.1` behind the proxy |

Introspection must return `active: true`, a stable end-user `sub`, the `telegram` scope, and an `aud` containing the exact resource URL (for example `https://assistant.example.org/mcp`). Configure the provider to issue this scope only on user-delegated grants. The service checks each request, including expiry, issuer and token type when those fields are supplied. A provider failure closes access.

## 2. Start the service and enroll accounts

From the repository checkout, with the settings above loaded, run the following on the host.

```sh
bun install --frozen-lockfile
mkdir -p -m 700 "$TELEGRAM_ACCOUNTS_DIR"
bun run hosted:start
```

Use your process manager to keep the server running. A GET to `/.well-known/oauth-protected-resource/mcp` should report your public resource and issuer. An unauthenticated request to `/mcp` should return `401` with a Bearer challenge.

For each member, obtain their stable OAuth subject from the trusted identity provider. In a **private, trusted terminal** for enrollment, run the command below with the same issuer and storage root. The account owner completes the Telegram sign-in. Provide isolated terminal access for this step without granting members access to the shared session volume or to other users’ credentials. The server has no web form for uploading sessions or asking users to send login codes through chat.

```sh
bun run hosted:enroll '<verified subject>'
```

Each profile is bound to the exact issuer and subject. The service keeps each Telegram session in a separate owner-only file. The host operator can access those files and is trusted with the linked accounts. Use encrypted storage and restrict host access. A user can terminate the linked Telegram device in **Settings → Devices**. To remove access through ChatGPT, revoke their provider grant. Telegram Login’s ordinary OAuth scopes establish identity and do not grant personal cloud history. [Telegram login scopes](https://core.telegram.org/bots/telegram-login#available-scopes)

## 3. Register and share in ChatGPT

1. Open **Plugins → Add → Add custom MCP server** in the target ChatGPT workspace. Enter **Unofficial Telegram Assistant** and the public URL ending in `/mcp`.
2. Select OAuth and enter the **ChatGPT client** settings from your provider. Use the callback shown by ChatGPT when finishing the provider registration. Create the plugin and connect your enrolled test identity.
3. Verify all four tools appear. Ask it to find a chat and read one message. To check delivery yourself, ask it to send a short message to **Saved Messages** and confirm receipt in Telegram.
4. In the plugin’s **Share** menu, invite specific members or choose workspace-directory visibility. Each enrolled member installs the plugin and connects their own identity. Workspace administrators control who can share the plugin and which actions are available. [Connect a custom MCP server](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [Workspace sharing](https://help.openai.com/en/articles/20001256-plugins-in-chatgpt)

These steps produce the install link in your workspace. A source checkout alone does not create that link. The Telegram permissions and history limitations in the [project README](../README.md#what-gets-shared) also apply to the hosted edition.
