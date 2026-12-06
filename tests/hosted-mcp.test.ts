import { expect, test } from "bun:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler, MCP_SCOPE, type AccountTools } from "../src/hosted/mcp.ts";

const origin = "https://telegram.example.test";
const issuer = "https://identity.example.test";
const endpoint = origin + "/mcp";

function account(owner: string, sent: string[]): AccountTools {
  const message = {
    chat_id: "123", message_id: 9, sender: owner, text: owner + " private message",
    date: 1700000000, direction: "inbound" as const, content_type: "text", reply_to_message_id: null,
  };
  return {
    async listChats() {
      return { chats: [{ chat_id: "123", title: owner, kind: "private", archived: false, unread_count: 1 }], next_offset: null };
    },
    async readMessages() {
      return { messages: [message], next_before_message_id: null };
    },
    async sendMessage({ text, reply_to_message_id }) {
      sent.push(text);
      return { message: { ...message, text, direction: "outbound", reply_to_message_id: reply_to_message_id ?? null } };
    },
  };
}

test("resource discovery advertises the configured authority and the bearer challenge", async () => {
  const handler = createMcpHandler({ publicOrigin: origin, authorizationServer: issuer, resolveAccount: async () => null });
  for (const suffix of ["", "/mcp"]) {
    const response = await handler(new Request(origin + "/.well-known/oauth-protected-resource" + suffix));
    expect(await response.json()).toMatchObject({
      resource: endpoint, authorization_servers: [issuer], scopes_supported: [MCP_SCOPE],
    });
  }
  for (const authorization of [null, "Bearer unknown", "Basic dXNlcg=="]) {
    const headers = new Headers();
    if (authorization) headers.set("Authorization", authorization);
    const response = await handler(new Request(endpoint, { method: "POST", headers }));
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain('resource_metadata="' + origin + '/.well-known/oauth-protected-resource/mcp"');
  }
  const foreign = await handler(new Request(endpoint, { method: "POST", headers: { Origin: "https://foreign.example" } }));
  expect(foreign.status).toBe(403);
  expect(() => createMcpHandler({ publicOrigin: "http://remote.example", authorizationServer: issuer, resolveAccount: async () => null })).toThrow("HTTPS");
});

test("HTTP clients see four OAuth tools, use separate accounts, and lose access on revocation", async () => {
  const firstSent: string[] = [], secondSent: string[] = [];
  const connections = new Map([["alice-grant", account("Alice", firstSent)], ["bob-grant", account("Bob", secondSent)]]);
  const handler = createMcpHandler({
    publicOrigin: origin, authorizationServer: issuer, resolveAccount: async key => connections.get(key) ?? null,
  });
  async function connect(token: string) {
    const client = new Client({ name: "installed-chatgpt-plugin", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
      fetch: (input, init) => handler(new Request(input, init)),
    });
    await client.connect(transport);
    return client;
  }
  const [alice, bob] = await Promise.all([connect("alice-grant"), connect("bob-grant")]);
  try {
    const { tools } = await alice.listTools();
    expect(tools.map(t => t.name).sort()).toEqual(["list_chats", "read_messages", "reply_to_message", "send_message"]);
    for (const tool of tools) expect(tool._meta?.securitySchemes).toEqual([{ type: "oauth2", scopes: [MCP_SCOPE] }]);
    const read = { name: "read_messages", arguments: { chat_id: "123" } };
    const [a, b] = await Promise.all([alice.callTool(read), bob.callTool(read)]);
    expect(a.structuredContent).toMatchObject({ messages: [{ text: "Alice private message" }] });
    expect(b.structuredContent).toMatchObject({ messages: [{ text: "Bob private message" }] });
    await bob.callTool({ name: "reply_to_message", arguments: { chat_id: "123", message_id: 9, text: "Got it" } });
    expect(secondSent).toEqual(["Got it"]);
    expect(firstSent).toEqual([]);
    connections.delete("bob-grant");
    await expect(bob.callTool(read)).rejects.toThrow();
    expect((await alice.callTool(read)).isError).not.toBe(true);
  } finally {
    await Promise.all([alice.close(), bob.close()]);
  }
});

test("an unavailable token store fails closed without disclosing diagnostics", async () => {
  const handler = createMcpHandler({
    publicOrigin: origin, authorizationServer: issuer,
    resolveAccount: async () => { throw new Error("sensitive identity provider diagnostic"); },
  });
  const response = await handler(new Request(endpoint, { method: "POST", headers: { Authorization: "Bearer test" } }));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("diagnostic");
});

test("supports clients that initialize using the 2025 streamable HTTP handshake", async () => {
  const handler = createMcpHandler({
    publicOrigin: origin, authorizationServer: issuer, resolveAccount: async () => account("Alice", []),
  });
  const response = await handler(new Request(endpoint, {
    method: "POST", headers: {
      Authorization: "Bearer alice", Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy-client", version: "1" },
    } }),
  }));
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('"protocolVersion":"2025-11-25"');
});
