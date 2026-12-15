// POST /linq/webhook. Verify -> validate -> persist a minimal job in the chat's Durable Object -> 200.
// Nothing slow happens here: Linq's delivery timeout is 10 s and it retries 5xx, so persistence
// failures return 503 (retryable) and everything else returns 200.
import { normalizeHandle, parseInbound, type InboundMessage } from "./events";
import { verifyWebhook } from "./verify";
import type { EnqueueResult } from "../chat/types";
import { reportIfEligible, type TelemetryEnv } from "../telemetry/ms";

interface WebhookLog { recordWebhook(outcome: string, kind: string, etype: string): Promise<void> }
const etypeOf = (j: unknown): string => (typeof j === "object" && j !== null && typeof (j as Record<string, unknown>)["event_type"] === "string" ? String((j as Record<string, unknown>)["event_type"]) : "none");

export interface WebhookEnv extends TelemetryEnv {
  LINQ_WEBHOOK_SECRET?: string;
  ID_SALT?: string;
  LINQ_PHONE_NUMBER?: string;
  CHAT: { getByName(name: string): { enqueue(msg: InboundMessage): Promise<EnqueueResult> } };
}

export const MAX_BODY_BYTES = 256 * 1024;

const reply = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra },
  });

/** Stable, non-reversible chat identity: HMAC-SHA256(ID_SALT, "chat:" + sender), 128 bits as hex. */
export async function chatId(salt: string, sender: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`chat:${sender}`)));
  return [...sig.subarray(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleWebhook(request: Request, env: WebhookEnv, ctx?: { waitUntil(p: Promise<unknown>): void }, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (request.method !== "POST") return reply(405, { error: "method_not_allowed" }, { allow: "POST" });

  // Fail closed until fully configured: Linq will retry 5xx for up to an hour.
  if (!env.LINQ_WEBHOOK_SECRET || !env.ID_SALT || !env.LINQ_PHONE_NUMBER) {
    console.log(JSON.stringify({ event: "webhook_unconfigured" }));
    return reply(503, { error: "unavailable" }, { "retry-after": "60" });
  }

  // Content-free arrival log for operations (best effort, never blocks or changes the response).
  const logArrival = (outcome: string, kind: string, etype: string) => {
    try {
      const agg = (env as unknown as { AGGREGATE?: { getByName(n: string): WebhookLog } }).AGGREGATE;
      if (agg && ctx) ctx.waitUntil(agg.getByName("aggregate").recordWebhook(outcome, kind, etype).catch(() => undefined));
    } catch { /* never affects the delivery */ }
  };

  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return reply(413, { error: "too_large" });
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return reply(413, { error: "too_large" });

  // Signature over the exact raw body, with the library's 5-minute replay window.
  if (!verifyWebhook(raw, request.headers, env.LINQ_WEBHOOK_SECRET)) {
    console.log(JSON.stringify({ event: "webhook_rejected", reason: "signature" }));
    logArrival("rejected_signature", "none", "none");
    return reply(401, { error: "invalid_signature" });
  }

  let json: unknown;
  try { json = JSON.parse(raw); } catch { logArrival("rejected_json", "none", "none"); return reply(400, { error: "invalid_json" }); }

  const parsed = parseInbound(json, env.LINQ_PHONE_NUMBER);
  if (!parsed.ok) {
    console.log(JSON.stringify({ event: "webhook_ignored", reason: parsed.ignore }));
    logArrival(`ignored:${parsed.ignore}`, "none", etypeOf(json));
    return reply(200, { ok: true, ignored: parsed.ignore });
  }

  try {
    const id = await chatId(env.ID_SALT, parsed.message.sender);
    const fromOwner = !!env.OWNER_PHONE && normalizeHandle(env.OWNER_PHONE) !== "" && normalizeHandle(env.OWNER_PHONE) === normalizeHandle(parsed.message.sender);
    const outcome = await env.CHAT.getByName(id).enqueue({ ...parsed.message, ...(fromOwner ? { fromOwner: true } : {}) });
    console.log(JSON.stringify({ event: "webhook_accepted", outcome, kind: parsed.message.media ? "photo" : "text" }));
    logArrival(outcome, parsed.message.media ? "photo" : "text", etypeOf(json));
    // Real-user ping (off until the contract is confirmed). Only for a newly queued human message; never blocks the reply.
    if (outcome === "queued" && ctx && !/^(?:SHARE|CONFIRM) (?:p-)?[a-f0-9]{24}\b/i.test(parsed.message.text ?? "")) ctx.waitUntil(reportIfEligible(env, parsed.message.sender, parsed.message.text, fetchImpl));
    return reply(200, { ok: true, outcome });
  } catch {
    console.error("webhook: persistence failed"); // no error text: it could contain internals
    return reply(503, { error: "unavailable" }, { "retry-after": "30" });
  }
}
