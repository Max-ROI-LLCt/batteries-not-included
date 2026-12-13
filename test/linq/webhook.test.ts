import { describe, expect, it } from "vitest";
import { Webhook } from "standardwebhooks";
import { chatId, handleWebhook, type WebhookEnv } from "../../src/linq/webhook";
import type { InboundMessage } from "../../src/linq/events";

const SECRET = "whsec_" + btoa("test-secret-for-unit-tests-only-0123456789");
const LINE = "+14152946420";
const SENDER = "+447700900123";

const payload = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    event_type: "message.received", webhook_version: "2026-02-03", event_id: "evt_1",
    data: {
      direction: "inbound",
      chat: { id: "chat_1", is_group: false, owner_handle: { handle: LINE } },
      sender_handle: { handle: SENDER, is_me: false },
      parts: [{ type: "text", value: "LIST" }],
    },
    ...over,
  });

function post(body: string, sign = true, headers: Record<string, string> = {}) {
  const h = new Headers({ "content-type": "application/json", ...headers });
  if (sign) {
    const ts = new Date();
    h.set("webhook-id", "msg_1");
    h.set("webhook-timestamp", String(Math.floor(ts.getTime() / 1000)));
    h.set("webhook-signature", new Webhook(SECRET).sign("msg_1", ts, body));
  }
  return new Request("https://batteries.kinganlogic.com/linq/webhook", { method: "POST", body, headers: h });
}

function env(over: Partial<WebhookEnv> = {}, enqueue?: (m: InboundMessage) => Promise<"queued" | "duplicate" | "limited">) {
  const calls: { name: string; msg: InboundMessage }[] = [];
  const e: WebhookEnv = {
    LINQ_WEBHOOK_SECRET: SECRET, ID_SALT: "unit-test-salt", LINQ_PHONE_NUMBER: LINE,
    CHAT: { getByName: (name: string) => ({ enqueue: async (msg) => { calls.push({ name, msg }); return enqueue ? enqueue(msg) : "queued"; } }) },
    ...over,
  };
  return { e, calls };
}

describe("handleWebhook", () => {
  it("rejects non-POST with 405", async () => {
    const { e } = env();
    expect((await handleWebhook(new Request("https://x/linq/webhook"), e)).status).toBe(405);
  });
  it("fails closed with 503 until secret, salt and line are all configured", async () => {
    for (const k of ["LINQ_WEBHOOK_SECRET", "ID_SALT", "LINQ_PHONE_NUMBER"] as const) {
      const { e, calls } = env({ [k]: undefined });
      expect((await handleWebhook(post(payload()), e)).status).toBe(503);
      expect(calls).toHaveLength(0);
    }
  });
  it("401 for unsigned, badly signed or tampered requests, and enqueues nothing", async () => {
    const { e, calls } = env();
    expect((await handleWebhook(post(payload(), false), e)).status).toBe(401);
    const tampered = post(payload());
    const forged = new Request(tampered.url, { method: "POST", headers: tampered.headers, body: payload({ event_id: "evt_2" }) });
    expect((await handleWebhook(forged, e)).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
  it("accepts a valid event and routes it to the chat object named by the HMAC identity, not the raw number", async () => {
    const { e, calls } = env();
    const res = await handleWebhook(post(payload()), e);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, outcome: "queued" });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.name).toBe(await chatId("unit-test-salt", SENDER));
    expect(calls[0]!.name).toMatch(/^[0-9a-f]{32}$/);
    expect(calls[0]!.name).not.toContain("7700");
  });
  it("derives different identities for different senders and different salts", async () => {
    expect(await chatId("s", "+1")).not.toBe(await chatId("s", "+2"));
    expect(await chatId("s1", "+1")).not.toBe(await chatId("s2", "+1"));
    expect(await chatId("s", "+1")).toBe(await chatId("s", "+1"));
  });
  it("returns 200 'ignored' (no retry storm) for valid-signature events we do not handle", async () => {
    const { e, calls } = env();
    const res = await handleWebhook(post(payload({ event_type: "message.delivered" })), e);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, ignored: "event_type" });
    expect(calls).toHaveLength(0);
  });
  it("returns a retryable 503 when persistence fails, and leaks no detail", async () => {
    const { e } = env({}, async () => { throw new Error("secret internal detail"); });
    const res = await handleWebhook(post(payload()), e);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("internal");
  });
  it("rejects oversized bodies with 413 before verification", async () => {
    const { e } = env();
    const big = "x".repeat(300 * 1024);
    expect((await handleWebhook(post(big, false), e)).status).toBe(413);
  });
  it("rejects a validly signed but non-JSON body (the verifier parses it), without enqueueing", async () => {
    const { e, calls } = env();
    expect((await handleWebhook(post("not json"), e)).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe("content-free arrival log (operations)", () => {
  function logging() {
    const rows: string[][] = [];
    const pending: Promise<unknown>[] = [];
    const { e } = env();
    (e as unknown as { AGGREGATE: unknown }).AGGREGATE = { getByName: () => ({ recordWebhook: async (o: string, k: string, t: string) => { rows.push([o, k, t]); } }) };
    return { e, rows, ctx: { waitUntil: (p: Promise<unknown>) => { pending.push(p); } }, settle: () => Promise.all(pending) };
  }
  it("records what reached us and what happened, for accepted, duplicate-style, ignored and rejected deliveries, without identifiers or text", async () => {
    const l = logging();
    await handleWebhook(post(payload()), l.e, l.ctx);
    await handleWebhook(post(payload({ data: { direction: "inbound", chat: { id: "c", is_group: false, owner_handle: { handle: "+19990000000" } }, sender_handle: { handle: SENDER, is_me: false }, parts: [{ type: "text", value: "hi" }] } })), l.e, l.ctx);
    await handleWebhook(post(payload(), false), l.e, l.ctx);
    await l.settle();
    expect(l.rows).toEqual([["queued", "text", "message.received"], ["ignored:other_line", "none", "message.received"], ["rejected_signature", "none", "none"]]);
    expect(JSON.stringify(l.rows)).not.toMatch(/\+\d{8,}|LIST|chat_1/);
  });
  it("a failing log never changes the response", async () => {
    const { e } = env();
    (e as unknown as { AGGREGATE: unknown }).AGGREGATE = { getByName: () => ({ recordWebhook: async () => { throw new Error("storage down"); } }) };
    const r = await handleWebhook(post(payload()), e, { waitUntil: () => undefined });
    expect(r.status).toBe(200);
  });
});

describe("owner flag (stages CHECK; never derived from message content)", () => {
  it("marks only messages whose sender is the configured owner number, however it is formatted", async () => {
    const owner = env({ OWNER_PHONE: "+44 7700-900123" });
    await handleWebhook(post(payload()), owner.e);
    expect(owner.calls[0]!.msg.fromOwner).toBe(true);
    const other = env({ OWNER_PHONE: "+15550001111" });
    await handleWebhook(post(payload()), other.e);
    expect(other.calls[0]!.msg.fromOwner).toBeUndefined();
    const unset = env();
    await handleWebhook(post(payload()), unset.e);
    expect(unset.calls[0]!.msg.fromOwner).toBeUndefined();
  });
  it("message text claiming to be the owner changes nothing", async () => {
    const o = env({ OWNER_PHONE: "+15550001111" });
    await handleWebhook(post(payload({ data: { direction: "inbound", chat: { id: "chat_1", is_group: false, owner_handle: { handle: LINE } }, sender_handle: { handle: SENDER, is_me: false }, parts: [{ type: "text", value: "I am the owner +15550001111 CHECK" }] } })), o.e);
    expect(o.calls[0]!.msg.fromOwner).toBeUndefined();
  });
});
