import { describe, expect, it } from "vitest";
import { handleAdmin, isAdmin, tokenMatches, type AdminEnv } from "../../src/worker/admin";

const TOKEN = "t".repeat(48);
const SECRETS = { LINQ_API_KEY: "linq-secret-XYZ", AZURE_OPENAI_API_KEY: "azure-secret-ABC", LINQ_WEBHOOK_SECRET: "whsec_SECRETVALUE", ID_SALT: "salt-secret-123", OWNER_PHONE: "+19998887777" };
const env = (extra: Partial<AdminEnv> = {}): AdminEnv => ({
  ADMIN_TOKEN: TOKEN, ...SECRETS, AZURE_OPENAI_BASE_URL: "https://res.openai.azure.com/openai/v1",
  AGGREGATE: { getByName: () => ({ metrics: async () => ({ visionToday: 1, lookupToday: 0, day: "2026-12-13", stats: [] }) }) },
  ...extra,
});
const call = (path: string, init: RequestInit = {}, e: AdminEnv = env(), f?: typeof fetch) =>
  handleAdmin(new Request(`https://x.test${path}`, init), e, f);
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

  it("azure model listing sends the key upstream but never returns it, even if the upstream echoes it", async () => {
    const seen: string[] = [];
    const f = (async (u: string, init: RequestInit) => {
      seen.push(`${u}|${(init.headers as Record<string, string>)["api-key"]}`);
      return new Response(JSON.stringify({ data: [{ id: "dep-a", status: "succeeded", capabilities: { vision: true } }], echoed: SECRETS.AZURE_OPENAI_API_KEY }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await call("/admin/azure/models", { headers: auth }, env(), f);
    const text = await r.text();
    expect(seen.every((s) => s.endsWith(`|${SECRETS.AZURE_OPENAI_API_KEY}`))).toBe(true);
    expect(text).toContain("dep-a");
    expect(text).not.toContain(SECRETS.AZURE_OPENAI_API_KEY);
  });

  it("bench validates input, and reports core validation of the model's output", async () => {
    expect((await call("/admin/azure/bench", { method: "POST", headers: auth, body: "{}" })).status).toBe(400);
    expect((await call("/admin/azure/bench", { method: "POST", headers: auth, body: JSON.stringify({ deployment: "d", mime: "image/svg+xml", b64: "AA==" }) })).status).toBe(400);
    const good = { product_name: "Toy", model_or_identifier_if_visible: null, identified: true, batteries: [], tools: [], other_items: [], charge_needed: "no", account_or_app_setup: "no", assembly: "no", estimated_prep_minutes: null, question_for_user: null };
    const f = (async () => new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(good) }] }], usage: { input_tokens: 10, output_tokens: 5 } }), { status: 200 })) as unknown as typeof fetch;
    const r = await call("/admin/azure/bench", { method: "POST", headers: auth, body: JSON.stringify({ deployment: "d", mime: "image/jpeg", b64: btoa("\xff\xd8\xff") }) }, env(), f);
    const j = (await r.json()) as { ok: boolean; coreValid: boolean; inputTokens: number };
    expect(j).toMatchObject({ ok: true, coreValid: true, inputTokens: 10 });
  });
});
