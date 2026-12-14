// Wire contract between the Worker and the out-of-process Luxor executor (a small full-Node service that drives the official SDK).
// Pure WebCrypto + JSON, so it runs identically in workerd, Node and Lambda.
//
// Request  POST <executor URL>   JSON body {v:1,url,finalUrl,contentType,sha256,bytes(base64)}
//   x-bni-ts   unix seconds when signed
//   x-bni-sig  hex HMAC-SHA256(secret, `${ts}.${body}`)
// The executor never receives a user, chat, phone number or message: only a public manufacturer document the Worker already
// fetched and hashed. Response: always JSON; 200 with {ok,...} for an executed (or cleanly failed) check, 401/400/413/429/5xx otherwise.
export const PROTOCOL_VERSION = 1;
export const MAX_REMOTE_DOC_BYTES = 3_000_000;
/**
 * Lambda's synchronous request payload limit is 6 MB (https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html) and a
 * function URL wraps the request in an event JSON (headers, request context, JSON string escaping of the body). A 3 MB document is
 * 4,000,000 base64 characters plus about 1 KB of JSON; this cap leaves 1.5 MB of slack for the envelope and escaping. Enforced by the
 * Worker BEFORE sending and again by the executor.
 */
export const MAX_REQUEST_BODY_CHARS = 4_500_000;
export const SIGNATURE_WINDOW_S = 60;

export interface ExecRequest { v: 1; url: string; finalUrl: string; contentType: string; sha256: string; bytes: string }
export interface ExecFinding { type: string; count: number; included: "yes" | "no" | "unknown"; quote: string }
export interface ExecClosed { sessionId: string | null; verified: "terminated" | "terminating" | "not_terminated" | "unknown" | "none" }
/** Content-free stage timings (ms) measured inside the executor: where the wall time goes. */
export interface ExecTimings { stages: Array<[string, number]>; verifyMs: number; runMs: number; totalMs: number }
export type ExecResponse =
  | { timings?: ExecTimings; ok: true; signals?:Record<string,string|null>; findings: ExecFinding[]; rejected: number; provenance: { sha256: string; bytes: number; retrievedAt: string; mode: "direct" | "transfer"; parser: string; engine: string; sessionId: string; vmMs: number; finalUrl: string }; closed: ExecClosed }
  | { timings?: ExecTimings; ok: false; reason: string; stage: string | null; closed: ExecClosed };

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function sign(secret: string, ts: number, body: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(`${ts}.${body}`)));
}

/** Constant-time comparison of two hex signatures. */
export async function verifySignature(secret: string, ts: string | null | undefined, sig: string | null | undefined, body: string, nowMs: number): Promise<boolean> {
  if (!secret || !ts || !sig || !/^\d{9,12}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  if (Math.abs(nowMs / 1000 - Number(ts)) > SIGNATURE_WINDOW_S) return false;
  const want = await sign(secret, Number(ts), body);
  let d = 0;
  for (let i = 0; i < 64; i++) d |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return d === 0;
}

export function toB64(b: Uint8Array): string { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
export function fromB64(s: string): Uint8Array { const bin = atob(s); const o = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }
