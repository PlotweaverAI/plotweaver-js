import { describe, expect, it, vi } from "vitest";
import { PlotWeaver } from "../src/index.js";
import { tokenExpiry } from "../src/core.js";

const BASE = "https://api.test/v1";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tok = (secondsLeft: number, n = "a") => `pw_tmp_${b64({ k: "x", s: ["speech"], e: Math.floor(Date.now() / 1000) + secondsLeft, n })}.sig`;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function make(handler: (req: Request) => Response, opts: Record<string, unknown>) {
  const seen: Request[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as string, init);
    seen.push(req);
    return handler(req);
  });
  return { client: new PlotWeaver({ baseURL: BASE, fetch: fetchFn as typeof fetch, ...opts }), seen };
}

describe("client tokens", () => {
  it("mints a token with the API key", async () => {
    const { client, seen } = make(() => json(201, { token: "pw_tmp_x.y", expires_at: "2026-12-19T10:00:00Z", expires_in: 600, scopes: ["speech"] }), { apiKey: "pw_prod_k" });
    const t = await client.tokens.create({ scopes: ["speech"], ttl_seconds: 600 });
    expect(t.token).toBe("pw_tmp_x.y");
    expect(seen[0]!.url).toBe(`${BASE}/tokens`);
    expect(seen[0]!.headers.get("x-api-key")).toBe("pw_prod_k");
    expect(JSON.parse(await seen[0]!.text())).toEqual({ scopes: ["speech"], ttl_seconds: 600 });
  });

  it("reads the expiry from a token", () => {
    const t = tok(600);
    expect(Math.abs(tokenExpiry(t)! - (Date.now() + 600_000))).toBeLessThan(2000);
    expect(tokenExpiry("pw_tmp_garbage")).toBeUndefined();
  });

  it("sends a fixed token like a key", async () => {
    const t = tok(600);
    const { client, seen } = make(() => json(200, { translated_text: "x", source_language: "en", target_language: "ha" }), { token: t });
    await client.translations.create({ text: "Hi", source_language: "en", target_language: "ha" });
    expect(seen[0]!.headers.get("x-api-key")).toBe(t);
  });

  it("refreshes from the token function before expiry and after a 401", async () => {
    let n = 0;
    const source = vi.fn(async () => tok(n++ === 0 ? 10 : 600, String(n)));
    let first401 = true;
    const { client, seen } = make((req) => {
      if (req.headers.get("x-api-key") === "expired" && first401) {
        first401 = false;
        return json(401, { detail: "Token expired: ask your server for a new one" });
      }
      return json(200, { translated_text: "x", source_language: "en", target_language: "ha" });
    }, { token: source });
    await client.translations.create({ text: "Hi", source_language: "en", target_language: "ha" });
    // first token had 10 s left (< 30 s): fetched again before the next call
    await client.translations.create({ text: "Hi", source_language: "en", target_language: "ha" });
    expect(source).toHaveBeenCalledTimes(2);
    expect(seen[1]!.headers.get("x-api-key")).not.toBe(seen[0]!.headers.get("x-api-key"));

    const s2 = vi.fn().mockResolvedValueOnce("expired").mockResolvedValue(tok(600));
    const m = make((req) => (req.headers.get("x-api-key") === "expired" ? json(401, { detail: "expired" }) : json(200, { translated_text: "x", source_language: "en", target_language: "ha" })), { token: s2 });
    await m.client.translations.create({ text: "Hi", source_language: "en", target_language: "ha" });
    expect(s2).toHaveBeenCalledTimes(2);
    expect(m.seen).toHaveLength(2);
  });

  it("does not loop on a refused token", async () => {
    const s = vi.fn(async () => tok(600));
    const { client, seen } = make(() => json(401, { detail: "Invalid API key" }), { token: s });
    await expect(client.translations.create({ text: "Hi", source_language: "en", target_language: "ha" })).rejects.toThrow();
    expect(seen).toHaveLength(2);
  });

  it("allows tokens in a browser but not keys", () => {
    const g = globalThis as { document?: unknown };
    g.document = {};
    try {
      expect(() => new PlotWeaver({ apiKey: "pw_prod_k" })).toThrow(/browser/);
      expect(() => new PlotWeaver({ token: tok(600) })).not.toThrow();
      expect(() => new PlotWeaver({ token: async () => tok(600) })).not.toThrow();
    } finally {
      delete g.document;
    }
  });
});
