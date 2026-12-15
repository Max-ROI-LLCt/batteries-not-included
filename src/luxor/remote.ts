// Worker side of the executor protocol: send the already-fetched, already-hashed maker document to the executor and read back its
// result. The Worker never trusts the result blindly: the caller re-confirms every finding against its own copy of the document.
import { MAX_REMOTE_DOC_BYTES, MAX_REQUEST_BODY_CHARS, PROTOCOL_VERSION, sign, toB64, type ExecRequest, type ExecResponse } from "./protocol";
import type { WorkerDocument } from "./check";
import { LuxorError } from "./connect";
import { regionOfFunctionUrl, signV4, type AwsCreds } from "./sigv4";

export interface RemoteOptions { url: string; secret: string; /** SigV4 credentials of the dedicated invoker identity; required for a Lambda function URL (AWS_IAM auth). */ aws?: AwsCreds; fetch?: typeof fetch; now?: () => number; timeoutMs?: number }

/** The executor must be an https URL (http only for 127.0.0.1 in local tests), no credentials, no fragment. */
export function checkExecutorUrl(raw: string, allowLocal = false): URL | null {
  try {
    const u = new URL(raw);
    if (u.username || u.password || u.hash) return null;
    if (u.protocol === "https:") return u;
    if (allowLocal && u.protocol === "http:" && u.hostname === "127.0.0.1") return u;
    return null;
  } catch { return null; }
}

export async function remoteExecute(doc: WorkerDocument, o: RemoteOptions & { allowLocal?: boolean }): Promise<ExecResponse> {
  if (doc.bytes.length > MAX_REMOTE_DOC_BYTES) throw new LuxorError("remote", "document_too_large");
  const req: ExecRequest = { v: PROTOCOL_VERSION as 1, url: doc.url, finalUrl: doc.finalUrl, contentType: doc.contentType, sha256: doc.sha256, bytes: toB64(doc.bytes) };
  const body = JSON.stringify(req);
  const value = await postToExecutor(body, o);
  const r = value as Partial<ExecResponse> | null;
  if (!r || typeof r !== "object" || typeof r.ok !== "boolean") throw new LuxorError("remote", "bad_response");
  return r as ExecResponse;
}

export async function postToExecutor(body: string, o: RemoteOptions & {allowLocal?:boolean}): Promise<unknown> {
  const f = o.fetch ?? ((u: string, i?: RequestInit) => fetch(u, i));
  const now = o.now ?? Date.now;
  const target = checkExecutorUrl(o.url, o.allowLocal === true);
  if (!target) throw new LuxorError("remote", "bad_executor_url");
  if (body.length > MAX_REQUEST_BODY_CHARS) throw new LuxorError("remote", "payload_too_large");
  const ts = Math.floor(now() / 1000);
  const region = regionOfFunctionUrl(target.hostname);
  // A real Lambda function URL is AWS_IAM: refuse to send anything without the invoker credentials (fail closed, never unsigned).
  if (region && !o.aws) throw new LuxorError("remote", "no_aws_credentials");
  if (o.aws && !region) throw new LuxorError("remote", "bad_executor_url");
  let res: Response;
  try {
    const base = { "content-type": "application/json", "x-bni-ts": String(ts), "x-bni-sig": await sign(o.secret, ts, body) };
    const headers = region && o.aws ? await signV4({ method: "POST", url: target.toString(), headers: base, body, region, service: "lambda", creds: o.aws, now: new Date(now()) }) : base;
    res = await f(target.toString(), {
      method: "POST", redirect: "manual", body,
      headers,
      signal: AbortSignal.timeout(o.timeoutMs ?? 55_000),
    });
  } catch (e) {
    throw new LuxorError("remote", e instanceof Error && e.name === "TimeoutError" ? "timeout" : "network");
  }
  if (res.status !== 200) { try { await res.body?.cancel(); } catch { /* ignore */ } throw new LuxorError("remote", `http_${res.status}`); }
  const text = await res.text();
  if (text.length > 64 * 1024) throw new LuxorError("remote", "response_too_large");
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new LuxorError("remote", "bad_json"); }
  return j;
}
