// The Worker-side CHECK: fetch the maker's document ourselves (bounded, SSRF-safe), run the parser inside a real Luxor sandbox in
// transfer mode (the proven baseline: the VM never needs general internet), and reduce the result to the core's CheckOutcome.
// Independent of Linq. Every run leaves one content-free monitoring record.
import type { CheckOutcome } from "../core";
import { DEFAULT_PAGE_LIMITS, fetchDocument, htmlToText } from "../lookup/page";
import { confirmFindings, runCheck, type VerifiedFinding } from "./check";
import { MAX_REMOTE_DOC_BYTES, type ExecFinding } from "./protocol";
import { remoteExecute } from "./remote";
import { luxorFetchClient, type ClosedInfo } from "./client";
import { LuxorError, type FetchLike } from "./connect";

export interface CheckRecord {
  ok: boolean;
  /** "ok" or a short machine reason. */
  reason: string;
  /** Sanitized failure stage:code from the transport, if any (e.g. "data_Run:network"). Never message text. */
  stage: string | null;
  mode: "direct" | "transfer" | "none";
  findings: number;
  rejected: number;
  totalMs: number;
  vmMs: number | null;
  sessionId: string | null;
  terminated: "terminated" | "terminating" | "not_terminated" | "unknown" | "none";
  host: string;
  docSha12: string | null;
}

export interface ServiceDeps {
  /** Direct Luxor access from the Worker (fetch transport). Unused when `executor` is set. */
  apiKey?: string;
  /** Preferred: a full-Node executor that drives the official SDK (see src/luxor-exec). */
  executor?: { url: string; secret: string; aws?: { accessKeyId: string; secretAccessKey: string }; allowLocal?: boolean };
  baseUrl?: string;
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  dataPlaneSuffixes?: string[];
  /** Test only: allow http / test hosts for the document fetch. */
  testHosts?: readonly string[];
  /** Test only: accept a local http data plane. */
  allowLocalHttp?: boolean;
  record(r: CheckRecord): Promise<void>;
}

/** Item / UPC from the Worker's own text of the page. Labeled matches only; never guessed. */
export function extractIdentifiers(text: string): { item?: string; upc?: string } {
  const out: { item?: string; upc?: string } = {};
  const upc = /\bUPC\s*(?:code)?\s*[:#-]?\s*(\d{12})\b/i.exec(text)?.[1];
  if (upc) out.upc = upc;
  const item = /\b(?:item|model)\s*(?:#|no\.?|number)\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{3,14})\b/i.exec(text)?.[1];
  if (item && /\d/.test(item)) out.item = item;
  return out;
}

/** The isolated Python reader and the Worker's PDF.js reader must see the same printed claim. */
export async function verifyCheckDocument(url: string, doc: Extract<Awaited<ReturnType<typeof fetchDocument>>, { ok: true }>, claims: ExecFinding[], signals?:Record<string,unknown>): Promise<{ findings: VerifiedFinding[]; rejected: number; operatingEvidence?:string[] }> {
  const candidates = [signals?.power,signals?.data].filter((s):s is string=>typeof s==="string" && s.length>=18 && s.length<=300 && !/https?:|[<>]/i.test(s));
  let pdfText: string | undefined;
  if (doc.contentType === "application/pdf" || new TextDecoder().decode(doc.bytes.subarray(0, 5)) === "%PDF-") {
    if (!claims.length && !candidates.length) return { findings: [], rejected: 0 };
    const { manualText } = await import("../lookup/manual");
    try { pdfText = await manualText(Uint8Array.from(doc.bytes), Date.now() + 3500); }
    catch { pdfText = ""; }
  }
  const checked = confirmFindings({url,...doc},claims,pdfText);
  if (!candidates.length) return checked;
  const normalize = (s:string)=>" "+s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu," ").trim()+" ";
  const text=normalize(pdfText ?? htmlToText(new TextDecoder().decode(doc.bytes)));
  const operatingEvidence=candidates.filter(s=>text.includes(normalize(s)));
  return operatingEvidence.length ? {...checked,operatingEvidence} : checked;
}

export async function performCheck(url: string, host: string, d: ServiceDeps): Promise<CheckOutcome> {
  const now = d.now ?? Date.now;
  const t0 = now();
  const rec: CheckRecord = { ok: false, reason: "unavailable", stage: null, mode: "none", findings: 0, rejected: 0, totalMs: 0, vmMs: null, sessionId: null, terminated: "none", host: host.slice(0, 80), docSha12: null };
  const finish = async (o: CheckOutcome): Promise<CheckOutcome> => {
    rec.totalMs = now() - t0;
    try { await d.record(rec); } catch { /* monitoring never affects the reply */ }
    return o;
  };
  const fail = (reason: Extract<CheckOutcome, { ok: false }>["reason"]): Promise<CheckOutcome> => { rec.reason = reason; return finish({ ok: false, reason }); };

  const doc = await fetchDocument(url, { ...DEFAULT_PAGE_LIMITS, maxBytes: d.executor ? MAX_REMOTE_DOC_BYTES : 6_000_000, timeoutMs: 6000, ...(d.testHosts ? { testHosts: d.testHosts } : {}) }, d.fetch as typeof fetch | undefined);
  if (!doc.ok) { rec.stage = `document:${doc.reason}`; return fail("document"); }
  rec.docSha12 = doc.sha256.slice(0, 12);

  if (d.executor) return performRemote(url, doc, d, rec, finish, fail);

  let closed: ClosedInfo | null = null;
  if (!d.apiKey) { rec.stage = "config:no_luxor_access"; return fail("unavailable"); }
  const client = luxorFetchClient({
    apiKey: d.apiKey, ...(d.baseUrl ? { baseUrl: d.baseUrl } : {}), ...(d.fetch ? { fetch: d.fetch } : {}), ...(d.sleep ? { sleep: d.sleep } : {}), ...(d.dataPlaneSuffixes ? { dataPlaneSuffixes: d.dataPlaneSuffixes } : {}), ...(d.allowLocalHttp ? { allowLocalHttp: true } : {}),
    onClosed: (i) => { closed = i; },
  });
  const r = await runCheck(client, { url, finalUrl: doc.finalUrl, contentType: doc.contentType, bytes: doc.bytes, sha256: doc.sha256 }, {
    mode: "transfer", deadlineMs: 40_000, now, ...(d.testHosts ? { testHosts: d.testHosts } : {}),
    onError: (e) => { rec.stage = e instanceof LuxorError ? `${e.stage}:${e.code}` : "unexpected"; },
  });
  if (closed) { rec.terminated = (closed as ClosedInfo).verified; rec.sessionId = (closed as ClosedInfo).sessionId; }
  if (!r.ok) {
    rec.reason = r.reason;
    if (r.reason === "timeout") return fail("timeout");
    if (r.reason === "unreadable_document" || r.reason === "unsupported_document") return fail("unreadable");
    if (r.reason === "bad_url") return fail("document");
    return fail("unavailable");
  }
  const checked = await verifyCheckDocument(url, doc, r.findings,r.signals);
  rec.ok = true; rec.reason = "ok"; rec.mode = r.provenance.mode; rec.findings = checked.findings.length; rec.rejected = r.rejected + checked.rejected; rec.vmMs = r.provenance.vmMs; rec.sessionId = r.provenance.sessionId;
  const isHtml = doc.contentType !== "application/pdf";
  const identifiers = isHtml ? extractIdentifiers(htmlToText(new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(doc.bytes))) : {};
  return finish({
    ok: true,
    ...(checked.operatingEvidence ? {operatingEvidence:checked.operatingEvidence} : {}),
    findings: checked.findings.map((f) => ({ type: f.type, count: f.count, included: f.included, quote: f.quote })),
    rejected: rec.rejected,
    ...(identifiers.item || identifiers.upc ? { identifiers } : {}),
    provenance: { sha256: r.provenance.sha256, bytes: r.provenance.bytes, retrievedAt: Date.parse(r.provenance.retrievedAt), mode: r.provenance.mode, sessionId: r.provenance.sessionId, vmMs: r.provenance.vmMs, url: r.provenance.finalUrl },
  });
}

/**
 * Executor path. The Worker still fetched and hashed the document itself, and re-confirms every finding the executor returns
 * against its own copy; the executor's claims about the VM (session id, termination) are recorded as reported, not re-observed.
 */
async function performRemote(
  url: string,
  doc: Extract<Awaited<ReturnType<typeof fetchDocument>>, { ok: true }>,
  d: ServiceDeps,
  rec: CheckRecord,
  finish: (o: CheckOutcome) => Promise<CheckOutcome>,
  fail: (r: Extract<CheckOutcome, { ok: false }>["reason"]) => Promise<CheckOutcome>,
): Promise<CheckOutcome> {
  const ex = d.executor!;
  let res;
  try {
    res = await remoteExecute({ url, finalUrl: doc.finalUrl, contentType: doc.contentType, bytes: doc.bytes, sha256: doc.sha256 }, { url: ex.url, secret: ex.secret, ...(ex.aws ? { aws: ex.aws } : {}), ...(d.fetch ? { fetch: d.fetch as typeof fetch } : {}), ...(d.now ? { now: d.now } : {}), ...(ex.allowLocal ? { allowLocal: true } : {}) });
  } catch (e) {
    rec.stage = e instanceof LuxorError ? `${e.stage}:${e.code}` : "remote:unexpected";
    rec.reason = "unavailable";
    return fail(e instanceof LuxorError && e.code === "timeout" ? "timeout" : e instanceof LuxorError && e.code === "payload_too_large" ? "document" : "unavailable");
  }
  rec.sessionId = res.closed?.sessionId ?? null;
  rec.terminated = res.closed?.verified ?? "none";
  if (!res.ok) {
    rec.stage = (res.stage ? `exec:${res.stage}` : "exec").slice(0, 80);
    rec.reason = res.reason;
    if (res.reason === "timeout") return fail("timeout");
    if (res.reason === "unreadable_document" || res.reason === "unsupported_document") return fail("unreadable");
    if (res.reason === "bad_url") return fail("document");
    return fail("unavailable");
  }
  // Independent confirmation, and a hard identity check: the executor must have parsed exactly the bytes we sent.
  if (res.provenance.sha256 !== doc.sha256 || res.provenance.bytes !== doc.bytes.length || typeof res.provenance.sessionId !== "string" || !res.provenance.sessionId) {
    rec.stage = "exec:identity_mismatch"; rec.reason = "unavailable";
    return fail("unavailable");
  }
  const confirmed = await verifyCheckDocument(url, doc, Array.isArray(res.findings) ? res.findings.slice(0, 12) : [],res.signals);
  const rejected = confirmed.rejected + (typeof res.rejected === "number" ? res.rejected : 0);
  rec.ok = true; rec.reason = "ok"; rec.mode = "transfer"; rec.findings = confirmed.findings.length; rec.rejected = rejected; rec.vmMs = Number(res.provenance.vmMs) || null; rec.sessionId = res.provenance.sessionId;
  const isHtml = doc.contentType !== "application/pdf";
  const identifiers = isHtml ? extractIdentifiers(htmlToText(new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(doc.bytes))) : {};
  return finish({
    ok: true,
    ...(confirmed.operatingEvidence ? {operatingEvidence:confirmed.operatingEvidence} : {}),
    findings: confirmed.findings.map((f) => ({ type: f.type, count: f.count, included: f.included, quote: f.quote })),
    rejected,
    ...(identifiers.item || identifiers.upc ? { identifiers } : {}),
    provenance: { sha256: doc.sha256, bytes: doc.bytes.length, retrievedAt: Date.parse(res.provenance.retrievedAt) || (d.now ?? Date.now)(), mode: "transfer", sessionId: res.provenance.sessionId, vmMs: Number(res.provenance.vmMs) || 0, url: doc.finalUrl },
  });
}
