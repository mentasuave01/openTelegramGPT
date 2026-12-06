type IntrospectionConfig = {
  endpoint: string;
  issuer: string;
  resource: string;
  clientId: string;
  clientSecret: string;
};

type Fetcher = (url: URL, init: RequestInit) => Promise<Response>;

export class IntrospectionUnavailable extends Error {
  constructor() {
    super("The authorization server could not verify this request.");
  }
}

function httpsUrl(value: string): URL {
  const url = URL.parse(value);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("Configure an HTTPS OAuth endpoint, issuer, and resource without embedded credentials or fragments.");
  }
  return url;
}

// OAuth client_secret_basic form-encodes each component before joining them.
function encodeCredential(value: string): string {
  return new URLSearchParams([["", value]]).toString().slice(1);
}

function authorizedSubject(claims: Record<string, unknown>, issuer: string, resource: string): string | null {
  if (!claims.active || (claims.iss !== undefined && claims.iss !== issuer)) return null;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audience.every(value => typeof value === "string") || !audience.includes(resource)) return null;
  if (typeof claims.sub !== "string" || !claims.sub.trim()) return null;
  if (typeof claims.scope !== "string" || !claims.scope.split(" ").includes("telegram")) return null;
  if (claims.token_type !== undefined && (typeof claims.token_type !== "string" || claims.token_type.toLowerCase() !== "bearer")) return null;
  if (claims.token_use !== undefined && claims.token_use !== "access" && claims.token_use !== "access_token") return null;

  const now = Math.floor(Date.now() / 1000);
  if (claims.exp !== undefined && (typeof claims.exp !== "number" || !Number.isSafeInteger(claims.exp) || claims.exp <= now)) return null;
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || !Number.isSafeInteger(claims.nbf) || claims.nbf > now)) return null;
  return claims.sub;
}

export function createTokenIntrospector(config: IntrospectionConfig, fetcher: Fetcher = fetch) {
  const endpoint = httpsUrl(config.endpoint);
  const { issuer, resource, clientId, clientSecret } = config;
  httpsUrl(issuer);
  httpsUrl(resource);
  if (!clientId || !clientSecret) throw new Error("Configure the OAuth introspection client credentials.");
  const basic = Buffer.from(encodeCredential(clientId) + ":" + encodeCredential(clientSecret)).toString("base64");

  return async (token: string): Promise<string | null> => {
    if (!/^[A-Za-z0-9._~+/-]+=*$/.test(token) || /\s/.test(token)) return null;
    let claims: unknown;
    try {
      const response = await fetcher(endpoint, {
        method: "POST",
        headers: { Authorization: "Basic " + basic, Accept: "application/json" },
        body: new URLSearchParams({ token, token_type_hint: "access_token" }),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (response.status !== 200) throw new IntrospectionUnavailable();
      claims = await response.json();
    } catch {
      // Never surface an upstream body, exception, or request containing secrets.
      throw new IntrospectionUnavailable();
    }
    if (!claims || typeof claims !== "object" || Array.isArray(claims)
        || !("active" in claims) || typeof claims.active !== "boolean") throw new IntrospectionUnavailable();
    return authorizedSubject(claims as Record<string, unknown>, issuer, resource);
  };
}
