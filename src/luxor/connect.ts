// Minimal Connect-protocol client over plain fetch (JSON codec). Why this exists: the official @luxorai/sandbox SDK
// speaks HTTP/2 gRPC through node:http2, which Cloudflare Workers stub out ("The http2.connect method is not implemented"),
// and its data plane (exec / file write) hard-codes that transport. Connect's JSON codec needs only fetch.
// Everything here is bounded (time, bytes) and never puts credentials or response bodies into error text.

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** A transport or service failure reduced to a stage and a short machine code. Safe to log and to store. */
export class LuxorError extends Error {
  constructor(readonly stage: string, readonly code: string, readonly http?: number) {
    super(`${stage}:${code}`);
    this.name = "LuxorError";
  }
}

const CODE = /^[a-z_]{3,32}$/;
const MAX_UNARY_RESPONSE = 1_000_000;
const MAX_STREAM_RESPONSE = 512 * 1024;

async function readBounded(res: Response, max: number): Promise<Uint8Array> {
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { void reader.cancel(); throw new LuxorError("response", "too_large"); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out;
}

async function failure(stage: string, res: Response): Promise<LuxorError> {
  let code = `http_${res.status}`;
  try {
    const j = JSON.parse(new TextDecoder().decode(await readBounded(res, 4096))) as { code?: unknown };
    if (typeof j.code === "string" && CODE.test(j.code)) code = j.code;
  } catch { /* keep the http_ code */ }
  return new LuxorError(stage, code, res.status);
}

function base(headers: Record<string, string>, contentType: string): Record<string, string> {
  return { "content-type": contentType, "connect-protocol-version": "1", "connect-accept-encoding": "identity", accept: contentType, ...headers };
}

export async function connectUnary(f: FetchLike, url: string, headers: Record<string, string>, body: unknown, timeoutMs: number, stage: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await f(url, { method: "POST", headers: base(headers, "application/json"), body: JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new LuxorError(stage, (e as { name?: string })?.name === "TimeoutError" || (e as { name?: string })?.name === "AbortError" ? "timeout" : "network");
  }
  if (res.status !== 200) throw await failure(stage, res);
  try {
    const parsed = JSON.parse(new TextDecoder().decode(await readBounded(res, MAX_UNARY_RESPONSE))) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch (e) {
    if (e instanceof LuxorError) throw e;
    throw new LuxorError(stage, "bad_response");
  }
}

function envelope(flags: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = flags;
  new DataView(out.buffer).setUint32(1, payload.length, false);
  out.set(payload, 5);
  return out;
}

/**
 * One request carrying all client frames up front, then the server's frames are read as they arrive. This fits server streaming
 * and half-duplex "bidi" calls whose client side is fully known (a command start followed by stdin close). Whether the service
 * accepts a half-duplex bidi call over fetch is verified only by a real deployed run, never assumed.
 */
export async function connectStream(
  f: FetchLike, url: string, headers: Record<string, string>, frames: unknown[], timeoutMs: number, stage: string, onFrame: (frame: Record<string, unknown>) => void,
): Promise<void> {
  const enc = new TextEncoder();
  const parts = frames.map((fr) => envelope(0, enc.encode(JSON.stringify(fr))));
  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { body.set(p, o); o += p.length; }
  let res: Response;
  try {
    res = await f(url, { method: "POST", headers: base(headers, "application/connect+json"), body, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new LuxorError(stage, (e as { name?: string })?.name === "TimeoutError" || (e as { name?: string })?.name === "AbortError" ? "timeout" : "network");
  }
  if (res.status !== 200) throw await failure(stage, res);
  if (!(res.headers.get("content-type") ?? "").startsWith("application/connect+json")) throw new LuxorError(stage, "bad_content_type");
  if (!res.body) throw new LuxorError(stage, "empty");

  const reader = res.body.getReader();
  let buf = new Uint8Array();
  let total = 0;
  let ended = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_STREAM_RESPONSE) throw new LuxorError(stage, "too_large");
      const next = new Uint8Array(buf.length + value.length);
      next.set(buf); next.set(value, buf.length);
      buf = next;
      while (buf.length >= 5) {
        const len = new DataView(buf.buffer, buf.byteOffset).getUint32(1, false);
        if (len > MAX_STREAM_RESPONSE) throw new LuxorError(stage, "too_large");
        if (buf.length < 5 + len) break;
        const flags = buf[0]!;
        const payload = buf.slice(5, 5 + len);
        buf = buf.slice(5 + len);
        if (flags & 1) throw new LuxorError(stage, "compressed"); // we ask for identity
        let msg: Record<string, unknown>;
        try { msg = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>; } catch { throw new LuxorError(stage, "bad_frame"); }
        if (flags & 2) {
          const err = msg["error"] as { code?: unknown } | undefined;
          if (err) throw new LuxorError(stage, typeof err.code === "string" && CODE.test(err.code) ? err.code : "stream_error");
          ended = true;
        } else {
          onFrame(msg);
        }
      }
      if (ended) break;
    }
  } catch (e) {
    void reader.cancel().catch(() => undefined);
    if (e instanceof LuxorError) throw e;
    throw new LuxorError(stage, (e as { name?: string })?.name === "TimeoutError" || (e as { name?: string })?.name === "AbortError" ? "timeout" : "network");
  }
  if (!ended) throw new LuxorError(stage, "truncated");
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export function fromBase64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
