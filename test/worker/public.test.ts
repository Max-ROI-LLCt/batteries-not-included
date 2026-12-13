import { describe, expect, it } from "vitest";
import { handleRequest, type AppEnv } from "../../src/worker/handler";
import { handleBrain, BRAIN_LIMITS, type BrainEnv } from "../../src/worker/brain";
import { MIRROR_KINDS, isMirrorKind } from "../../src/worker/mirror";
import type { VisionResult } from "../../src/azure/vision";
import type { LookupOutcome } from "../../src/lookup/lookup";

const JPEG_B64 = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46));
const get = (path: string, env: AppEnv) => handleRequest(new Request(`https://example.test${path}`), env);

describe("GET /api/turns and the public feed", () => {
  const env = (turns: unknown[], stats: { replies: number; medianReplyMs: number | null; p95ReplyMs: number | null } = { replies: 0, medianReplyMs: null, p95ReplyMs: null }): AppEnv =>
    ({ AGGREGATE: { getByName: () => ({ health: async () => ({ schemaVersion: 1 }), recentTurns: async () => turns, publicStats: async () => stats }) } }) as unknown as AppEnv;

  it("empty state: no turns, honest note, never seeded", async () => {
    const j = (await (await get("/api/turns", env([]))).json()) as { turns: unknown[]; live: boolean; note: string };
    expect(j.turns).toEqual([]);
    expect(j.live).toBe(false);
    expect(j.note).toMatch(/No live conversations yet/);
  });
  it("returns what the store returns, plus aggregate latency, and renders it into the home page too", async () => {
    const turns = [{ at: "2026-12-13T01:02:00.000Z", side: "parent", text: "Sent a photo of a gift box" }, { at: "2026-12-13T01:02:00.000Z", side: "service", text: "Replied in 2.1 s" }];
    const e = env(turns, { replies: 3, medianReplyMs: 2100, p95ReplyMs: 2500 });
    const j = (await (await get("/api/turns", e)).json()) as { turns: unknown[]; stats: { median_reply_ms: number }; live: boolean };
    expect(j.turns).toHaveLength(2);
    expect(j.live).toBe(true);
    expect(j.stats.median_reply_ms).toBe(2100);
    const html = await (await get("/", e)).text();
    expect(html).toContain("Sent a photo of a gift box");
    expect(html).toContain("Median reply time across the last 3 replies: 2.1 s.");
  });
  it("503 (not a fake empty list) when storage cannot answer", async () => {
    const bad = { AGGREGATE: { getByName: () => ({ health: async () => { throw new Error("x"); }, recentTurns: async () => { throw new Error("x"); }, publicStats: async () => { throw new Error("x"); } }) } } as unknown as AppEnv;
    expect((await get("/api/turns", bad)).status).toBe(503);
  });
  it("the vocabulary is a closed allowlist of generic phrases: no placeholders, no digits, nothing user-derived", () => {
    for (const [k, v] of Object.entries(MIRROR_KINDS)) {
      expect(isMirrorKind(k)).toBe(true);
      expect(v.text).not.toMatch(/[{}$<>@]|\d/);
    }
    expect(isMirrorKind("__proto__")).toBe(false);
    expect(isMirrorKind("Sent a photo of a gift box")).toBe(false);
  });
  it("serves /privacy and /app.js with strict policies", async () => {
    const p = await get("/privacy", env([]));
    expect(p.status).toBe(200);
    const body = await p.text();
    expect(body).toMatch(/MIRROR OFF/);
    expect(body).toMatch(/not switched on yet/); // telemetry off by default
    expect(p.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
    const js = await get("/app.js", env([]));
    expect(js.headers.get("content-type")).toMatch(/javascript/);
    expect(await js.text()).not.toMatch(/innerHTML|eval\(|document\.write/);
  });
  it("privacy page states the competition counter as ON only when it is", async () => {
    const on = await (await get("/privacy", { ...env([]), TELEMETRY_ENABLED: "1" })).text();
    expect(on).toMatch(/first time a person messages the line/);
  });
});

describe("POST /api/brain", () => {
  const budgets = new Map<string, number>();
  const benv = (over: Partial<BrainEnv> = {}): BrainEnv => ({
    AZURE_OPENAI_API_KEY: "k", AZURE_OPENAI_BASE_URL: "https://az.example/openai/v1", AZURE_OPENAI_DEPLOYMENT: "d", ID_SALT: "salt",
    AGGREGATE: { getByName: () => ({ consumeBudget: async (kind: string, cap: number) => { const n = (budgets.get(kind) ?? 0) + 1; if (n > cap) return false; budgets.set(kind, n); return true; } }) },
    ...over,
  });
  const post = (body: unknown, init: RequestInit = {}) =>
    new Request("https://example.test/api/brain", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" }, body: typeof body === "string" ? body : JSON.stringify(body), ...init });
  const visionOk = async (): Promise<VisionResult> => ({ ok: true, ms: 10, inputTokens: 1, outputTokens: 1, extraction: {
    product_name: "Zeta Widget", model_or_identifier_if_visible: null, identified: true, batteries: [{ type: "AA", count: 2, included: "no", evidence: "Requires 2 AA batteries" }],
    tools: [], other_items: [], charge_needed: "no", account_or_app_setup: "no", assembly: "no", estimated_prep_minutes: null, question_for_user: null } });
  const lookupNone = async (): Promise<LookupOutcome> => ({ ok: true, finding: null, ms: 5, why: "x" });

  it("text turn runs the real core and returns replies plus a client-held state; nothing else", async () => {
    const r = await handleBrain(post({ text: "START" }), benv());
    expect(r.status).toBe(200);
    const j = (await r.json()) as { replies: { text: string }[]; state: { version: number; events: unknown[] } };
    expect(j.replies.length).toBeGreaterThan(0);
    expect(j.state.version).toBe(1);
    expect(j.state.events).toEqual([]);
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("photo turn: vision, then the gift appears in the returned state; the next turn uses that state", async () => {
    const r = await handleBrain(post({ image: { mime: "image/jpeg", b64: JPEG_B64 } }), benv(), { vision: visionOk, lookup: lookupNone });
    const j = (await r.json()) as { replies: { text: string }[]; state: unknown };
    expect(j.replies.map((x) => x.text).join(" ")).toMatch(/Zeta Widget/);
    const r2 = await handleBrain(post({ text: "SHOP", state: j.state }), benv());
    expect(((await r2.json()) as { replies: { text: string }[] }).replies.map((x) => x.text).join(" ")).toMatch(/AA batteries: need 2/);
  });
  it("is same-origin only", async () => {
    expect((await handleBrain(post({ text: "LIST" }, { headers: { "content-type": "application/json", origin: "https://evil.example" } }), benv())).status).toBe(403);
  });
  it("rejects early: wrong method/type, oversize, empty, bad json, bad image bytes, bad mime", async () => {
    expect((await handleBrain(new Request("https://example.test/api/brain"), benv())).status).toBe(405);
    expect((await handleBrain(post("x", { headers: { "content-type": "text/plain" } }), benv())).status).toBe(415);
    expect((await handleBrain(post({ text: "LIST" }, { headers: { "content-type": "application/json", "content-length": String(BRAIN_LIMITS.bodyBytes + 1) } }), benv())).status).toBe(413);
    expect((await handleBrain(post({}), benv())).status).toBe(400);
    expect((await handleBrain(post("{nope"), benv())).status).toBe(400);
    expect((await handleBrain(post({ image: { mime: "image/jpeg", b64: btoa("<html>not an image</html>") } }), benv())).status).toBe(400);
    expect((await handleBrain(post({ image: { mime: "application/pdf", b64: JPEG_B64 } }), benv())).status).toBe(400);
  });
  it("rejects a hostile or oversized client state without running anything", async () => {
    expect((await handleBrain(post({ text: "LIST", state: { version: 1, gifts: "x" } }), benv())).status).toBe(400);
    expect((await handleBrain(post({ text: "LIST", state: { version: 1, gifts: [], inventory: { __proto__: 1 }, nextGiftNumber: 1 } }), benv())).status).toBeLessThan(500);
    expect((await handleBrain(post({ text: "LIST", state: { version: 1, gifts: [], pad: "x".repeat(50_000) } }), benv())).status).toBe(413);
  });
  it("per-visitor and global daily budgets are enforced (429) without calling the AI", async () => {
    budgets.clear();
    let calls = 0;
    const counting = async (): Promise<VisionResult> => { calls++; return visionOk(); };
    const img = { image: { mime: "image/jpeg", b64: JPEG_B64 } };
    for (let i = 0; i < BRAIN_LIMITS.perIpPhotos; i++) expect((await handleBrain(post(img), benv(), { vision: counting, lookup: lookupNone })).status).toBe(200);
    const over = await handleBrain(post(img), benv(), { vision: counting, lookup: lookupNone });
    expect(over.status).toBe(429);
    expect(calls).toBe(BRAIN_LIMITS.perIpPhotos);
    budgets.clear();
    const tiny = benv({ BRAIN_DAILY_CAP: "1" });
    expect((await handleBrain(post(img, { headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.1" } }), tiny, { vision: counting, lookup: lookupNone })).status).toBe(200);
    const g = await handleBrain(post(img, { headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.2" } }), tiny, { vision: counting, lookup: lookupNone });
    expect(g.status).toBe(429);
    expect(((await g.json()) as { scope: string }).scope).toBe("everyone");
  });
  it("503 for a photo when the AI reader is not configured; text still works", async () => {
    budgets.clear();
    const noAz = benv({ AZURE_OPENAI_API_KEY: undefined });
    expect((await handleBrain(post({ image: { mime: "image/jpeg", b64: JPEG_B64 } }), noAz)).status).toBe(503);
    expect((await handleBrain(post({ text: "HELP" }), noAz)).status).toBe(200);
  });
  it("does not echo the visitor's address or any credential", async () => {
    budgets.clear();
    const t = await (await handleBrain(post({ text: "LIST" }), benv())).text();
    expect(t).not.toContain("203.0.113.9");
    expect(t).not.toMatch(/api[-_]?key|salt/i);
  });
});

describe("brand image for the optional contact card", () => {
  it("serves a real PNG publicly, cached, with nosniff", async () => {
    const res = await get("/brand/contact-card.png", {} as AppEnv);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    const b = new Uint8Array(await res.arrayBuffer());
    expect([...b.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(b.length).toBeGreaterThan(1000);
  });
});
