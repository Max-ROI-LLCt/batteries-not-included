import { describe, expect, it } from "vitest";
import { handleAdmin, isAdmin, tokenMatches, type AdminEnv } from "../../src/worker/admin";

const TOKEN = "t".repeat(48);
const SECRETS = { LINQ_API_KEY: "linq-secret-XYZ", AZURE_OPENAI_API_KEY: "azure-secret-ABC", LINQ_WEBHOOK_SECRET: "whsec_SECRETVALUE", ID_SALT: "salt-secret-123", OWNER_PHONE: "+19998887777" };
const env = (extra: Partial<AdminEnv> = {}): AdminEnv => ({
  ADMIN_TOKEN: TOKEN, ...SECRETS, AZURE_OPENAI_BASE_URL: "https://res.openai.azure.com/openai/v1",
  AGGREGATE: { getByName: () => ({ metrics: async () => ({ visionToday: 1, lookupToday: 0, day: "2026-12-13", stats: [], recent: [] }) }) },
  ...extra,
});
const call = (path: string, init: RequestInit = {}, e: AdminEnv = env()) =>
  handleAdmin(new Request(`https://x.test${path}`, init), e);
const auth = { authorization: `Bearer ${TOKEN}` };

describe("admin gate (fail closed, invisible)", () => {
  it("answers an ordinary 404 for missing, wrong, malformed or short tokens, and when ADMIN_TOKEN is unset", async () => {
    for (const init of [{}, { headers: { authorization: "Bearer nope" } }, { headers: { authorization: TOKEN } }, { headers: { authorization: `Basic ${TOKEN}` } }, { headers: { authorization: `Bearer ${TOKEN}x` } }]) {
      const r = await call("/admin/status", init);
      expect(r.status).toBe(404);
      expect(await r.json()).toEqual({ error: "not_found" });
    }
    expect((await call("/admin/status", { headers: auth }, env({ ADMIN_TOKEN: undefined }))).status).toBe(404);
    expect((await call("/admin/status", { headers: { authorization: "Bearer short" } }, env({ ADMIN_TOKEN: "short" }))).status).toBe(404);
  });

  it("unknown admin paths and wrong methods are 404 even with a valid token", async () => {
    expect((await call("/admin/nothing", { headers: auth })).status).toBe(404);
    expect((await call("/admin/status", { method: "POST", headers: auth })).status).toBe(404);
  });

  it("tokenMatches is exact", async () => {
    expect(await tokenMatches("a", "a")).toBe(true);
    expect(await tokenMatches("a", "b")).toBe(false);
    expect(await tokenMatches("", TOKEN)).toBe(false);
    expect(await isAdmin(new Request("https://x.test/", { headers: auth }), env())).toBe(true);
  });
});

describe("admin never reveals credentials", () => {
  it("status reports booleans and public config only", async () => {
    const r = await call("/admin/status", { headers: auth });
    const text = await r.text();
    expect(r.status).toBe(200);
    for (const v of Object.values(SECRETS)) expect(text).not.toContain(v);
    expect(text).not.toContain(TOKEN);
    const j = JSON.parse(text);
    expect(j.configured).toMatchObject({ LINQ_API_KEY: true, AZURE_OPENAI_API_KEY: true, ID_SALT: true });
    expect(j.vars.AZURE_HOST).toBe("res.openai.azure.com");
  });

  it("the temporary build-time routes no longer exist: even with a valid token they are plain 404s", async () => {
    for (const [path, method] of [
      ["/admin/azure/models", "GET"], ["/admin/azure/bench", "POST"], ["/admin/azure/probe-search", "POST"], ["/admin/lookup", "POST"],
      ["/admin/linq/line", "GET"], ["/admin/linq/register", "POST"], ["/admin/linq/unregister", "POST"], ["/admin/chat/owner", "GET"],
    ] as const) {
      const r = await call(path, { method, headers: auth, body: method === "POST" ? "{}" : undefined });
      expect(r.status, path).toBe(404);
    }
  });

  it("metrics are aggregate-only", async () => {
    const r = await call("/admin/metrics", { headers: auth });
    expect(r.status).toBe(200);
    expect(Object.keys((await r.json()) as object).sort()).toEqual(["day", "lookupToday", "recent", "stats", "visionToday"]);
  });
});
