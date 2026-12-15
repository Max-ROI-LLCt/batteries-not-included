import { describe, expect, it } from "vitest";
import { handleOps, isOps, linqReadOnlyState, tokenMatches, type OpsEnv } from "../../src/worker/ops";

const TOKEN = "t".repeat(48);
const SECRETS = { LINQ_API_KEY: "linq-secret-XYZ", AZURE_OPENAI_API_KEY: "azure-secret-ABC", LINQ_WEBHOOK_SECRET: "whsec_SECRETVALUE", ID_SALT: "salt-secret-123", OWNER_PHONE: "+19998887777" };
const agg = {
  metrics: async () => ({ visionToday: 1, lookupToday: 0, checkToday: 2, day: "2026-12-13", stats: [], recent: [] }),
  recentWebhooks: async () => [{ at: "2026-12-13T02:43:00.000Z", outcome: "queued", kind: "text", etype: "message.received", count: 1 }],
  reportedSummary: async () => ({ count: 1, at: ["2026-12-13T02:43:00.000Z"] }),
  recentChecks: async () => [{ at: "2026-12-13T04:36:52.000Z", ok: true, reason: "ok", stage: null, mode: "transfer", findings: 1, rejected: 0, totalMs: 1866, vmMs: 1708, sessionId: "01a26db0", terminated: "terminated", host: "zeta.example", docSha12: "07e5df4dd17f" }],
};
const env = (extra: Partial<OpsEnv> = {}): OpsEnv => ({
  OPS_TOKEN: TOKEN, ...SECRETS, LINQ_PHONE_NUMBER: "+14152946420", AZURE_OPENAI_BASE_URL: "https://res.openai.azure.com/openai/v1",
  AGGREGATE: { getByName: () => agg }, ...extra,
});
const call = (path: string, init: RequestInit = {}, e: OpsEnv = env()) => handleOps(new Request(`https://x.test${path}`, init), e);
const auth = { authorization: `Bearer ${TOKEN}` };

describe("ops gate (fail closed, invisible, GET only)", () => {
  it("answers an ordinary 404 for missing, wrong, malformed or short tokens, an unset secret, and every non-GET method", async () => {
    for (const init of [{}, { headers: { authorization: "Bearer nope" } }, { headers: { authorization: TOKEN } }, { headers: { authorization: `Basic ${TOKEN}` } }, { headers: { authorization: `Bearer ${TOKEN}x` } }]) {
      const r = await call("/ops/status", init);
      expect(r.status).toBe(404);
      expect(await r.json()).toEqual({ error: "not_found" });
    }
    expect((await call("/ops/status", { headers: auth }, env({ OPS_TOKEN: undefined }))).status).toBe(404);
    expect((await call("/ops/status", { headers: { authorization: "Bearer short" } }, env({ OPS_TOKEN: "short" }))).status).toBe(404);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) expect((await call("/ops/metrics", { method, headers: auth, body: "{}" })).status, method).toBe(404);
    expect((await call("/ops/nothing", { headers: auth })).status).toBe(404);
  });
  it("tokenMatches is exact", async () => {
    expect(await tokenMatches("a", "a")).toBe(true);
    expect(await tokenMatches("a", "b")).toBe(false);
    expect(await isOps(new Request("https://x.test/", { headers: auth }), env())).toBe(true);
  });
  it("the old build-time admin, benchmark, lookup, register and owner-chat routes are not served by this module", async () => {
    for (const p of ["/ops/azure/bench", "/ops/lookup", "/ops/linq/register", "/ops/linq/unregister", "/ops/chat/owner", "/ops/azure/models"]) expect((await call(p, { headers: auth })).status, p).toBe(404);
  });
});

describe("ops responses never reveal credentials or user data", () => {
  it("status, metrics, webhooks and telemetry carry booleans, public vars and aggregates only", async () => {
    for (const p of ["/ops/status", "/ops/metrics", "/ops/webhooks", "/ops/telemetry"]) {
      const r = await call(p, { headers: auth });
      const text = await r.text();
      expect(r.status, p).toBe(200);
      for (const v of Object.values(SECRETS)) expect(text, p).not.toContain(v);
      expect(text).not.toContain(TOKEN);
      expect(text).not.toMatch(/\+\d{8,}/);
    }
    const st = JSON.parse(await (await call("/ops/status", { headers: auth })).text());
    expect(st.configured).toMatchObject({ LINQ_API_KEY: true, AZURE_OPENAI_API_KEY: true, ID_SALT: true, OPS_TOKEN: true });
    expect(st.vars.AZURE_HOST).toBe("res.openai.azure.com");
  });
  it("telemetry shows our side of the count, never hashes", async () => {
    const j = (await (await call("/ops/telemetry", { headers: auth })).json()) as Record<string, unknown>;
    expect(j["linq_pings_sent"]).toBe(1);
    expect(JSON.stringify(j)).not.toMatch(/u_[0-9a-f]{24}/);
  });
});

describe("read-only Linq state", () => {
  const OWNER = "+19998887777", OUTSIDER = "+15551230000";
  function fakeClient(calls: string[]) {
    async function* pages<T>(xs: T[]) { for (const x of xs) yield x; }
    return {
      phoneNumbers: { list: async () => { calls.push("phoneNumbers.list"); return { phone_numbers: [{ phone_number: "+14152946420", line_status: "ACTIVE" }] }; } },
      contactCard: { retrieve: async () => { calls.push("contactCard.retrieve"); return { contact_cards: [{ phone_number: "+14152946420", first_name: "Batteries Not Included", is_active: true, image_url: "https://batteries.kinganlogic.com/brand/contact-card.png" }] }; } },
      webhookSubscriptions: { list: async () => { calls.push("webhookSubscriptions.list"); return { subscriptions: [
        { is_active: true, target_url: "https://batteries.kinganlogic.com/linq/webhook?version=2026-02-03", subscribed_events: ["message.received"], phone_numbers: ["+14152946420"] },
        { is_active: true, target_url: "https://webhook.linqapp.com/sandbox-welcome", subscribed_events: ["chat.created"], phone_numbers: null },
      ] }; } },
      chats: {
        listChats: () => { calls.push("chats.listChats"); return pages([
          { id: "chat-owner-secret-id", created_at: "2026-12-13T01:00:00Z", handles: [{ handle: "+14152946420", is_me: true }, { handle: OWNER, service: "RCS" }] },
          { id: "chat-outsider-secret-id", created_at: "2026-12-13T02:43:00Z", handles: [{ handle: "+14152946420", is_me: true }, { handle: OUTSIDER, service: "iMessage" }] },
        ]); },
        messages: { list: (id: string) => { calls.push("messages.list"); return pages(id.includes("outsider") ? [
          { created_at: "2026-12-13T02:43:10Z", is_from_me: false, delivery_status: "received", service: "iMessage", parts: [{ type: "text", value: "START private words" }] },
          { created_at: "2026-12-13T02:43:11Z", is_from_me: true, delivery_status: "delivered", service: "iMessage", parts: [{ type: "text", value: "Hi" }] },
        ] : []); } },
      },
    } as never;
  }
  it("reads line, contact card, subscriptions and a structural chat summary through GET methods only", async () => {
    const calls: string[] = [];
    const out = JSON.stringify(await linqReadOnlyState(env(), { client: fakeClient(calls) }));
    expect(new Set(calls)).toEqual(new Set(["phoneNumbers.list", "contactCard.retrieve", "webhookSubscriptions.list", "chats.listChats", "messages.list"]));
    expect(calls.every((c) => /\.(list|retrieve|listChats)$/.test(c))).toBe(true);
    const j = JSON.parse(out) as { contact_card: Array<Record<string, unknown>>; subscriptions: Array<Record<string, unknown>>; chats: Array<Record<string, unknown>> };
    expect(j.contact_card[0]).toMatchObject({ is_active: true, first_name: "Batteries Not Included", image_host: "batteries.kinganlogic.com" });
    expect(j.subscriptions.map((s) => s["ours"])).toEqual([true, false]);
    expect(j.subscriptions[1]).toMatchObject({ target: "webhook.linqapp.com/sandbox-welcome", events: ["chat.created"] });
    expect(j.chats.map((c) => c["role"])).toEqual(["owner", "outside"]);
    expect(j.chats[1]).toMatchObject({ inbound: 1, outbound: 1, inbound_media: 0 });
    // no phone numbers, chat ids or message text anywhere
    expect(out).not.toMatch(/\+\d{8,}|secret-id|private words|"Hi"/);
  });
  it("a Linq failure reports only a status number, never a body", async () => {
    const boom = { phoneNumbers: { list: async () => { throw Object.assign(new Error("body with +15551230000"), { status: 403 }); } }, contactCard: { retrieve: async () => { throw Object.assign(new Error("x"), { code: 2012, status: 404 }); } }, webhookSubscriptions: { list: async () => { throw new Error("net"); } }, chats: { listChats: () => { throw Object.assign(new Error("y"), { status: 500 }); } } } as never;
    const out = await linqReadOnlyState(env(), { client: boom });
    expect(out).toMatchObject({ line: { error: 403 }, contact_card: [], subscriptions: { error: "network" }, chats: { error: 500 } });
    expect(JSON.stringify(out)).not.toContain("+1555");
  });
});

describe("ops: sandbox CHECK monitoring", () => {
  it("/ops/checks reports mode, cap, today's count and content-free rows; never keys", async () => {
    const r = await call("/ops/checks", { headers: auth }, env({ LUXOR_API_KEY: "lx_secret_key_value", CHECK_MODE: "owner" }));
    expect(r.status).toBe(200);
    const text = await r.text();
    const j = JSON.parse(text);
    expect(j).toMatchObject({ mode: "owner", configured: true, today: 2, dailyCap: 20 });
    expect(j.checks[0]).toMatchObject({ ok: true, terminated: "terminated", vmMs: 1708 });
    expect(text).not.toMatch(/lx_secret_key_value|\+1999|salt-secret/);
  });
  it("/ops/checks is a 404 without the token and for non-GET", async () => {
    expect((await call("/ops/checks")).status).toBe(404);
    expect((await call("/ops/checks", { method: "POST", headers: auth })).status).toBe(404);
  });
  it("/ops/status shows whether the Luxor key is configured, not the key", async () => {
    const text = await (await call("/ops/status", { headers: auth }, env({ LUXOR_API_KEY: "lx_secret_key_value", CHECK_MODE: "owner" }))).text();
    expect(JSON.parse(text).configured.LUXOR_API_KEY).toBe(true);
    expect(text).not.toContain("lx_secret_key_value");
  });
  it("with an executor: reports 'remote', configured only when the secret exists, host only, never the secret or the path", async () => {
    const e1 = env({ CHECK_EXECUTOR_URL: "https://abc123.lambda-url.us-east-1.on.aws/run?x=1", CHECK_EXEC_SECRET: "exec_secret_value", CHECK_AWS_KEY_ID: "AKIATESTKEYID", CHECK_AWS_SECRET: "aws_secret_value", CHECK_MODE: "owner" });
    const t1 = await (await call("/ops/checks", { headers: auth }, e1)).text();
    expect(JSON.parse(t1)).toMatchObject({ executor: "remote", configured: true });
    const t2 = await (await call("/ops/status", { headers: auth }, e1)).text();
    expect(JSON.parse(t2)).toMatchObject({ vars: { CHECK_EXECUTOR_HOST: "abc123.lambda-url.us-east-1.on.aws" }, configured: { CHECK_EXEC_SECRET: true } });
    expect(t1 + t2).not.toMatch(/exec_secret_value|aws_secret_value|AKIATESTKEYID|\/run|x=1/);
    // a Lambda function URL without the invoker credentials is not usable (fail closed)
    const t4 = await (await call("/ops/checks", { headers: auth }, env({ CHECK_EXECUTOR_URL: "https://abc123.lambda-url.us-east-1.on.aws/", CHECK_EXEC_SECRET: "x", CHECK_MODE: "owner" }))).text();
    expect(JSON.parse(t4)).toMatchObject({ executor: "remote", configured: false });
    const t3 = await (await call("/ops/checks", { headers: auth }, env({ CHECK_EXECUTOR_URL: "https://abc123.lambda-url.us-east-1.on.aws/", CHECK_MODE: "owner" }))).text();
    expect(JSON.parse(t3)).toMatchObject({ executor: "remote", configured: false });
  });
});

it("limits retrospective billing lookups to authenticated, recorded terminal CHECK sessions", async () => {
  const path = "/ops/check-receipt?session=00000000-0000-4000-8000-000000000001";
  expect((await call(path)).status).toBe(404);
  expect((await call(path, {headers: auth})).status).toBe(404);
  expect((await call("/ops/check-receipt?session=unknown", {headers: auth})).status).toBe(404);
});
