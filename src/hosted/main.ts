import { createAccountResolver } from "./accounts.ts";
import { createTokenIntrospector } from "./auth.ts";
import { createMcpHandler } from "./mcp.ts";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} before starting the hosted server.`);
  return value;
}

export function runHostedServer() {
  const publicOrigin = required("MCP_PUBLIC_ORIGIN");
  const issuer = required("OAUTH_ISSUER");
  const findAccount = createAccountResolver(required("TELEGRAM_ACCOUNTS_DIR"), issuer);
  const introspect = createTokenIntrospector({
    endpoint: required("OAUTH_INTROSPECTION_URL"),
    clientId: required("OAUTH_INTROSPECTION_CLIENT_ID"),
    clientSecret: required("OAUTH_INTROSPECTION_CLIENT_SECRET"),
    issuer, resource: new URL("/mcp", publicOrigin).href,
  });
  const handler = createMcpHandler({
    publicOrigin, authorizationServer: issuer,
    async resolveAccount(token) {
      const subject = await introspect(token);
      return subject === null ? null : findAccount(subject);
    },
  });
  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535.");
  return Bun.serve({
    hostname: process.env.LISTEN_HOST ?? "127.0.0.1", port, fetch: handler,
    maxRequestBodySize: 1024 * 1024, idleTimeout: 120,
    error: () => new Response("Service unavailable", { status: 503, headers: { "Cache-Control": "no-store" } }),
  });
}

if (import.meta.main) {
  // GramJS sometimes logs Telegram objects directly. The hosted service uses
  // explicit process messages so neither content nor credentials enter logs.
  const quiet = () => {};
  Object.assign(console, { log: quiet, debug: quiet, info: quiet, warn: quiet, error: quiet });
  try {
    const server = runHostedServer();
    process.stderr.write(`Workspace MCP server listening on ${server.hostname}:${server.port}\n`);
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Could not start the workspace MCP server.") + "\n");
    process.exitCode = 1;
  }
}
