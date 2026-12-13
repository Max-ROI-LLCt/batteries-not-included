// The Luxor executor: a small full-Node service (AWS Lambda behind a function URL, or any Node host) that runs ONE sandbox CHECK
// per request with the official, already-proven @luxorai/sandbox SDK. It exists because the SDK's data plane needs node:http2,
// which Workers do not provide. Everything that matters to the product stays identical: transfer mode, the pinned in-VM parser,
// document SHA-256, quote confirmation, one VM per request, 60 s VM ceiling, verified termination.
//
// This module is platform-neutral (no Node imports): adapters (lambda.ts, scripts/luxor-exec-server.mjs) only translate HTTP.
import { runCheck, type SandboxClientLike, type SandboxSessionLike } from "../luxor/check";
import { fromB64, MAX_REMOTE_DOC_BYTES, PROTOCOL_VERSION, verifySignature, type ExecClosed, type ExecRequest, type ExecResponse } from "../luxor/protocol";

export interface ExecutorDeps {
  secret: string;
  client: SandboxClientLike;
  /** Re-reads the session from Luxor after cleanup. */
  verify(sessionId: string): Promise<ExecClosed["verified"]>;
  now?: () => number;
  /** Max simultaneous sandboxes this instance will start. */
  maxConcurrent?: number;
  /** Test only: allow http hosts in the document URL check. */
  testHosts?: readonly string[];
}
export interface HttpIn { method: string; headers: Record<string, string | undefined>; body: string }
export interface HttpOut { status: number; body: string }

let active = 0;
const out = (status: number, o: unknown): HttpOut => ({ status, body: JSON.stringify(o) });
const sha256Hex = async (b: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Test hook: concurrency is process-wide. */
export function _resetExecutorState(): void { active = 0; }

export async function handleExecute(req: HttpIn, d: ExecutorDeps): Promise<HttpOut> {
  const now = d.now ?? Date.now;
  if (req.method !== "POST") return out(405, { error: "method" });
  // Authenticate before parsing anything: signed timestamp, signed exact body.
  if (!(await verifySignature(d.secret, req.headers["x-bni-ts"], req.headers["x-bni-sig"], req.body, now()))) return out(401, { error: "unauthorized" });
  if (req.body.length > Math.ceil((MAX_REMOTE_DOC_BYTES * 4) / 3) + 4096) return out(413, { error: "too_large" });

  let r: ExecRequest;
  try { r = JSON.parse(req.body) as ExecRequest; } catch { return out(400, { error: "bad_json" }); }
  if (!r || r.v !== PROTOCOL_VERSION || typeof r.url !== "string" || typeof r.finalUrl !== "string" || typeof r.contentType !== "string" || typeof r.bytes !== "string" || typeof r.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(r.sha256)) return out(400, { error: "bad_request" });
  let bytes: Uint8Array;
  try { bytes = fromB64(r.bytes); } catch { return out(400, { error: "bad_base64" }); }
  if (bytes.length === 0 || bytes.length > MAX_REMOTE_DOC_BYTES) return out(413, { error: "too_large" });
  // The executor recomputes the hash itself: a document that does not match its claimed identity never reaches a sandbox.
  if ((await sha256Hex(bytes)) !== r.sha256) return out(400, { error: "sha_mismatch" });

  if (active >= (d.maxConcurrent ?? 2)) return out(429, { error: "busy" });
  active++;
  let sessionId: string | null = null;
  let stage: string | null = null;
  // Record the VM id as soon as it exists, even when the run later fails.
  const client: SandboxClientLike = {
    async create(o) {
      const s = await d.client.create(o);
      sessionId = s.id;
      return s as SandboxSessionLike;
    },
  };
  try {
    const res = await runCheck(client, { url: r.url, finalUrl: r.finalUrl, contentType: r.contentType, bytes, sha256: r.sha256 }, {
      mode: "transfer", deadlineMs: 40_000, now, ...(d.testHosts ? { testHosts: d.testHosts } : {}),
      onError: (e) => {
        const code = (e as { code?: unknown } | null)?.code;
        stage = e instanceof Error ? `${e.name}`.slice(0, 40) + (typeof code === "string" || typeof code === "number" ? `:${String(code).slice(0, 24)}` : "") : "unexpected";
      },
    });
    // runCheck has already closed the session; read it back from Luxor independently.
    let verified: ExecClosed["verified"] = "none";
    if (sessionId) { try { verified = await d.verify(sessionId); } catch { verified = "unknown"; } }
    const closed: ExecClosed = { sessionId, verified };
    if (!res.ok) return out(200, { ok: false, reason: res.reason, stage, closed } satisfies ExecResponse);
    return out(200, {
      ok: true, rejected: res.rejected, closed,
      findings: res.findings.map((f) => ({ type: f.type, count: f.count, included: f.included, quote: f.quote })),
      provenance: { sha256: res.provenance.sha256, bytes: res.provenance.bytes, retrievedAt: res.provenance.retrievedAt, mode: res.provenance.mode, parser: res.provenance.parser, engine: res.provenance.engine, sessionId: res.provenance.sessionId, vmMs: res.provenance.vmMs, finalUrl: res.provenance.finalUrl },
    } satisfies ExecResponse);
  } catch {
    return out(200, { ok: false, reason: "sandbox_unavailable", stage: "unexpected", closed: { sessionId, verified: "unknown" } } satisfies ExecResponse);
  } finally {
    active--;
  }
}
