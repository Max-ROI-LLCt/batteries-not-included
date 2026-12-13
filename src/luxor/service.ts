// The Worker-side CHECK: fetch the maker's document ourselves (bounded, SSRF-safe), run the parser inside a real Luxor sandbox in
// transfer mode (the proven baseline: the VM never needs general internet), and reduce the result to the core's CheckOutcome.
// Independent of Linq. Every run leaves one content-free monitoring record.
import type { CheckOutcome } from "../core";
import { DEFAULT_PAGE_LIMITS, fetchDocument, htmlToText } from "../lookup/page";
import { runCheck } from "./check";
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
  apiKey: string;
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

  const doc = await fetchDocument(url, { ...DEFAULT_PAGE_LIMITS, maxBytes: 6_000_000, timeoutMs: 6000, ...(d.testHosts ? { testHosts: d.testHosts } : {}) }, d.fetch as typeof fetch | undefined);
  if (!doc.ok) { rec.stage = `document:${doc.reason}`; return fail("document"); }
  rec.docSha12 = doc.sha256.slice(0, 12);

  let closed: ClosedInfo | null = null;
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
  rec.ok = true; rec.reason = "ok"; rec.mode = r.provenance.mode; rec.findings = r.findings.length; rec.rejected = r.rejected; rec.vmMs = r.provenance.vmMs; rec.sessionId = r.provenance.sessionId;
  const isHtml = doc.contentType !== "application/pdf";
  const identifiers = isHtml ? extractIdentifiers(htmlToText(new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(doc.bytes))) : {};
  return finish({
    ok: true,
    findings: r.findings.map((f) => ({ type: f.type, count: f.count, included: f.included, quote: f.quote })),
    rejected: r.rejected,
    ...(identifiers.item || identifiers.upc ? { identifiers } : {}),
    provenance: { sha256: r.provenance.sha256, bytes: r.provenance.bytes, retrievedAt: Date.parse(r.provenance.retrievedAt), mode: r.provenance.mode, sessionId: r.provenance.sessionId, vmMs: r.provenance.vmMs, url: r.provenance.finalUrl },
  });
}
