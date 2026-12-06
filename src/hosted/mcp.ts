import { createMcpHandler as createHttpTransport } from "@modelcontextprotocol/server";
import { createPluginServer } from "../server.ts";

export type AccountTools = Parameters<typeof createPluginServer>[0];
export const MCP_SCOPE = "telegram";

export interface HostedMcpOptions {
  publicOrigin: string;
  authorizationServer: string;
  /** Return only the account bound to a valid, unexpired grant for this resource and scope. */
  resolveAccount: (token: string) => Promise<AccountTools | null>;
}

function secureUrl(value: string): URL {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("Configure an HTTPS URL, or use a loopback HTTP URL for local testing.");
  }
  return url;
}

/** Streamable HTTP for the installed ChatGPT connection. The caller owns account resolution. */
export function createMcpHandler(options: HostedMcpOptions): (request: Request) => Promise<Response> {
  const base = secureUrl(options.publicOrigin);
  if (base.pathname !== "/") throw new Error("publicOrigin must contain only the scheme and host.");
  const issuer = options.authorizationServer;
  secureUrl(issuer);
  const metadataPath = "/.well-known/oauth-protected-resource";
  const challenge = `Bearer resource_metadata="${base.origin}${metadataPath}/mcp", scope="${MCP_SCOPE}"`;
  const metadata = {
    resource: base.origin + "/mcp",
    authorization_servers: [issuer],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ["header"],
  };

  return async request => {
    const path = new URL(request.url).pathname;
    if (path === metadataPath || path === metadataPath + "/mcp") {
      if (request.method !== "GET") return new Response(null, { status: 405, headers: { Allow: "GET" } });
      return Response.json(metadata, { headers: { "Access-Control-Allow-Origin": "*" } });
    }
    if (path !== "/mcp") return new Response(null, { status: 404 });
    const origin = request.headers.get("Origin");
    if (origin !== null && origin !== base.origin && origin !== "https://chatgpt.com") {
      return new Response(null, { status: 403 });
    }

    const match = /^Bearer +([a-zA-Z0-9._~+/=-]+)$/i.exec(request.headers.get("Authorization") ?? "");
    try {
      const account = match ? await options.resolveAccount(match[1]) : null;
      if (!account) {
        return new Response(null, {
          status: 401,
          headers: { "WWW-Authenticate": challenge, "Cache-Control": "no-store" },
        });
      }
      if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

      // Both modern and legacy requests get a fresh MCP server closed over just this principal.
      const handler = createHttpTransport(() => createPluginServer(account, [MCP_SCOPE]), {
        maxSubscriptions: 0,
        maxRequestBodySize: 128 * 1024,
      });
      const response = await handler.fetch(request);
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch {
      return Response.json({ error: "Service temporarily unavailable." }, {
        status: 503, headers: { "Cache-Control": "no-store" },
      });
    }
  };
}
