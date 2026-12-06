import { expect, test } from "bun:test";
import { createTokenIntrospector, IntrospectionUnavailable } from "../src/hosted/auth.ts";

const config = {
  endpoint: "https://identity.example.com/introspect",
  issuer: "https://identity.example.com",
  resource: "https://assistant.example.com/mcp",
  clientId: "plugin:id",
  clientSecret: "fake +secret",
};
const active = { active: true, aud: config.resource, scope: "telegram", sub: "user-123" };

test("introspects a bearer token with form-encoded client credentials and exact resource scope", async () => {
  const verify = createTokenIntrospector(config, async (url, init) => {
    const request = new Request(url, init);
    expect(request.url).toBe(config.endpoint);
    expect(request.method).toBe("POST");
    expect(request.redirect).toBe("error");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(request.headers.get("content-type")).toContain("application/x-www-form-urlencoded");
    const credentials = request.headers.get("authorization")!.slice("Basic ".length);
    expect(Buffer.from(credentials, "base64").toString()).toBe("plugin%3Aid:fake+%2Bsecret");
    expect(Object.fromEntries(new URLSearchParams(await request.text()))).toEqual({ token: "fixture+/=", token_type_hint: "access_token" });
    return Response.json({ ...active, iss: config.issuer, aud: ["another", config.resource], token_type: "Bearer" });
  });
  expect(await verify("fixture+/=")).toBe("user-123");
});

test("rejects inactive tokens, other subjects' token kinds, invalid dates, scope, issuer, or audience", async () => {
  for (const invalid of [
    { active: false }, { token_type: "DPoP" }, { token_type: ["Bearer"] }, { token_use: "id" },
    { token_type: "refresh_token" }, { scope: "telegram_other" }, { scope: "" }, { sub: " " },
    { iss: config.issuer + "/other" }, { aud: config.resource + "/other" }, { aud: [config.issuer] },
    { aud: undefined }, { exp: 1 }, { exp: "9999999999" }, { nbf: 9999999999 },
  ]) {
    const verify = createTokenIntrospector(config, async () => Response.json({ ...active, ...invalid }));
    expect(await verify("fixture")).toBeNull();
  }
  const verify = createTokenIntrospector(config, async () => Response.json(active));
  expect(await verify("fixture")).toBe("user-123");
});

test("uses a fixed TLS endpoint and sends no malformed bearer to the provider", async () => {
  expect(() => createTokenIntrospector({ ...config, endpoint: "http://identity.example.com/token" })).toThrow("HTTPS");
  expect(() => createTokenIntrospector({ ...config, endpoint: "https://user:pass@identity.example.com/token" })).toThrow("HTTPS");
  let calls = 0;
  const verify = createTokenIntrospector(config, async () => { calls++; return Response.json(active); });
  expect(await verify("Bearer fixture")).toBeNull();
  expect(await verify("fixture\n")).toBeNull();
  expect(calls).toBe(0);
});

test("upstream failures are distinguishable and never include provider diagnostics", async () => {
  const failures = [
    async () => new Response("provider diagnostic", { status: 403 }),
    async () => Response.json({ active: "true" }),
    async () => new Response("invalid JSON"),
    async (): Promise<Response> => { throw new Error(config.clientSecret); },
  ];
  for (const fetcher of failures) {
    const verify = createTokenIntrospector(config, fetcher);
    await expect(verify("fixture")).rejects.toThrow(IntrospectionUnavailable);
    await expect(verify("fixture")).rejects.toThrow("The authorization server could not verify this request.");
  }
});
