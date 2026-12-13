import { describe, expect, it } from "vitest";
import { Webhook } from "standardwebhooks";
import { verifyWebhook } from "../../src/linq/verify";

// A throwaway test secret generated for this file; it signs nothing real.
const SECRET = "whsec_" + btoa("test-secret-for-unit-tests-only-0123456789");
const body = JSON.stringify({ event_type: "message.received", event_id: "e1" });

function signed(over: { ts?: Date; id?: string; payload?: string; secret?: string } = {}) {
  const ts = over.ts ?? new Date();
  const id = over.id ?? "msg_1";
  const sig = new Webhook(over.secret ?? SECRET).sign(id, ts, over.payload ?? body);
  return new Headers({ "webhook-id": id, "webhook-timestamp": String(Math.floor(ts.getTime() / 1000)), "webhook-signature": sig });
}

describe("verifyWebhook", () => {
  it("accepts a valid signature over the exact raw body (Headers instance, as the Worker passes it)", () => {
    expect(verifyWebhook(body, signed(), SECRET)).toBe(true);
  });
  it("rejects a modified body", () => {
    expect(verifyWebhook(body + " ", signed(), SECRET)).toBe(false);
  });
  it("rejects a signature made with another secret", () => {
    expect(verifyWebhook(body, signed({ secret: "whsec_" + btoa("a-different-secret-xxxxxxxxxxxxxxxx") }), SECRET)).toBe(false);
  });
  it("rejects a stale timestamp (replay guard)", () => {
    expect(verifyWebhook(body, signed({ ts: new Date(Date.now() - 10 * 60_000) }), SECRET)).toBe(false);
  });
  it("rejects a far-future timestamp", () => {
    expect(verifyWebhook(body, signed({ ts: new Date(Date.now() + 10 * 60_000) }), SECRET)).toBe(false);
  });
  it("rejects missing headers", () => {
    expect(verifyWebhook(body, new Headers(), SECRET)).toBe(false);
  });
  it("fails closed with a missing or malformed secret", () => {
    expect(verifyWebhook(body, signed(), undefined)).toBe(false);
    expect(verifyWebhook(body, signed(), "")).toBe(false);
    expect(verifyWebhook(body, signed(), "not-a-whsec")).toBe(false);
  });
});
