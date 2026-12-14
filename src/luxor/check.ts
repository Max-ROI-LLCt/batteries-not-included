// Luxor CHECK orchestration: run the in-VM document parser on a REAL manufacturer document inside an isolated sandbox, then
// accept only what the Worker can independently confirm. Pure TypeScript over two small interfaces, so it is tested with a local
// fake sandbox and runs unchanged against the real Luxor SDK adapter (sdk.ts).
//
// Two document paths, same parser, same proof:
//   direct   the VM downloads the manufacturer URL itself (needs open outbound network, which Luxor withholds from workspaces
//            that have not purchased credits; docs: "Sandbox network access").
//   transfer the Worker already fetched the document (SSRF-bounded, hashed) and writes the genuine bytes into the VM.
// "auto" tries direct, and falls back to transfer when the VM cannot reach the site or got a different document (hash mismatch).
// Either way the provenance records the document SHA-256, the mode, the parser version and the VM session id.
import { supportedBattery } from "../core/battery-evidence";
import { checkPageUrl, htmlToText } from "../lookup/page";
import { PARSER_PY, PARSER_VERSION } from "./parser-source";

export interface ExecResultLike { exitCode: number; stdout: string; stderr: string }
export interface SandboxSessionLike {
  id: string;
  writeFile(path: string, data: Uint8Array | string): Promise<void>;
  /** argv form: no shell, so a URL or file name can never be interpreted as a command. */
  exec(argv: string[], opts: { timeoutMs: number }): Promise<ExecResultLike>;
  close(): Promise<void>;
}
export interface SandboxCreateOptions { name: string; allowInbound: false; allowOutbound: boolean; /** Egress allowlist: the document's host and (PDF only) the Python package index. Never the open internet. */ allowDomains?: string[]; maxDurationMs: number; cpuCores: number; memoryMb: number }
export interface SandboxClientLike { create(opts: SandboxCreateOptions): Promise<SandboxSessionLike> }

export interface WorkerDocument { url: string; finalUrl: string; sha256: string; bytes: Uint8Array; contentType: string }
export type CheckMode = "direct" | "transfer" | "auto";
export interface CheckOptions {
  mode?: CheckMode;
  /** Whole-run ceiling including session creation and cleanup. */
  deadlineMs?: number;
  now?: () => number;
  /** Where pypdf (pinned) is installed inside the VM, for PDFs. Skipped when the document is not a PDF. */
  pypdfSpec?: string;
  /** Receives the raw failure (for sanitized monitoring by the caller). Never shown to users. */
  onError?: (e: unknown) => void;
  /** Local test harness only: allow these http hosts in the URL check. */
  testHosts?: readonly string[];
}

export interface VerifiedFinding { type: string; count: number; included: "yes" | "no" | "unknown"; quote: string; confirmedByWorker: "text" | "hash" }
export interface Provenance {
  url: string; finalUrl: string; sha256: string; bytes: number; retrievedAt: string;
  mode: "direct" | "transfer"; directAttempt: "not_tried" | "ok" | "hash_mismatch" | `failed:${string}`;
  parser: string; engine: string; sessionId: string; vmMs: number;
}
export type CheckResult =
  | { ok: true; provenance: Provenance; findings: VerifiedFinding[]; rejected: number; signals: Record<string, string | null> }
  | { ok: false; reason: "bad_url" | "unsupported_document" | "sandbox_unavailable" | "timeout" | "parser_failed" | "bad_parser_output" | "unreadable_document" };

export const PYPDF_PIN = "pypdf==7.3.1";
const MAX_STDOUT = 64 * 1024;
const WORK = "/home/tenki/bni";
const DOC_PATH = `${WORK}/doc.bin`;
const PARSER_PATH = `${WORK}/parse.py`;
const DEPS = `${WORK}/deps`;

/** Letters and digits only, one space between runs: robust to entities, punctuation, dashes and spacing differences between two extractors. */
const norm = (s: string) => ` ${s.normalize("NFKC").toLowerCase().replace(/\u00d7/g, "x").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/**
 * The quote must appear in the Worker's own text on token boundaries. The parser may have cut the quote mid-word at either end
 * (it caps quotes at 300 characters), so the first and last tokens are not required to be whole words; every token between them is.
 */
export function containsQuote(hay: string, quote: string): boolean {
  const tokens = norm(quote).trim().split(" ").filter(Boolean);
  if (tokens.length === 0) return false;
  const core = tokens.length > 2 ? tokens.slice(1, -1) : tokens;
  return hay.includes(` ${core.join(" ")} `);
}
/** The quote itself must name the battery type as a whole word (so a finding for "AA" cannot rest on a quote about "AAA"). */
export function quoteNamesType(quote: string, type: string): boolean {
  if (!/^[A-Za-z0-9]{1,8}$/.test(type)) return false;
  return new RegExp(`(^|[^A-Za-z0-9])${type}([^A-Za-z0-9]|$)`, "i").test(quote);
}
const hex64 = /^[0-9a-f]{64}$/;

/** Strict validation of the parser's one JSON line: unknown shapes are rejected, never half-trusted. */
export function parseVmOutput(stdout: string): { sha256: string; bytes: number; kind: string; engine: string; findings: Array<{ type: string; count: number; included: "yes" | "no" | "unknown"; quote: string }>; signals: Record<string, string | null> } | null {
  if (stdout.length > MAX_STDOUT) return null;
  let j: unknown;
  try { j = JSON.parse(stdout.trim().split("\n").pop() ?? ""); } catch { return null; }
  if (typeof j !== "object" || j === null) return null;
  const o = j as Record<string, unknown>;
  if (o["v"] !== 1 || o["parser"] !== PARSER_VERSION || typeof o["sha256"] !== "string" || !hex64.test(o["sha256"])) return null;
  if (typeof o["bytes"] !== "number" || typeof o["kind"] !== "string" || typeof o["engine"] !== "string" || !Array.isArray(o["findings"])) return null;
  const findings: Array<{ type: string; count: number; included: "yes" | "no" | "unknown"; quote: string }> = [];
  for (const f of o["findings"].slice(0, 12)) {
    if (typeof f !== "object" || f === null) return null;
    const x = f as Record<string, unknown>;
    if (typeof x["type"] !== "string" || !/^[A-Z0-9]{1,10}$/.test(x["type"])) return null;
    if (typeof x["count"] !== "number" || !Number.isInteger(x["count"]) || x["count"] < 1 || x["count"] > 24) return null;
    if (x["included"] !== "yes" && x["included"] !== "no" && x["included"] !== "unknown") return null;
    if (typeof x["quote"] !== "string" || x["quote"].length < 8 || x["quote"].length > 300) return null;
    findings.push({ type: x["type"], count: x["count"], included: x["included"], quote: x["quote"] });
  }
  const signals: Record<string, string | null> = {};
  const s = typeof o["signals"] === "object" && o["signals"] !== null ? (o["signals"] as Record<string, unknown>) : {};
  for (const k of ["charge", "assembly", "setup","power","data"]) signals[k] = typeof s[k] === "string" && (s[k] as string).length <= 300 ? (s[k] as string) : null;
  return { sha256: o["sha256"], bytes: o["bytes"], kind: o["kind"], engine: o["engine"], findings, signals };
}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  let t: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<"timeout">((res) => { t = setTimeout(() => res("timeout"), ms); })]).finally(() => clearTimeout(t));
}

/** The VM may reach only what the job needs: the manufacturer host for a direct download, the package index for pypdf. */
function egress(doc: WorkerDocument, isPdf: boolean, mode: CheckMode): string[] {
  const hosts = new Set<string>();
  if (mode !== "transfer") { try { hosts.add(new URL(doc.finalUrl).hostname); hosts.add(new URL(doc.url).hostname); } catch { /* validated earlier */ } }
  if (isPdf) { hosts.add("pypi.org"); hosts.add("files.pythonhosted.org"); }
  return [...hosts];
}

/**
 * Independent confirmation: every quote must appear in the Worker's own text of the same document (HTML/text), or, for PDFs, the
 * VM must have parsed byte-identical content (matching SHA-256 is the proof, since the Worker has no PDF reader). Used for the
 * sandbox's own output and again, independently, for anything an out-of-process executor reports back.
 */
export function confirmFindings(doc: WorkerDocument, claimed: ReadonlyArray<{ type: string; count: number; included: "yes" | "no" | "unknown"; quote: string }>, pdfText?: string): { findings: VerifiedFinding[]; rejected: number } {
  const isPdf = doc.contentType === "application/pdf" || (doc.bytes[0] === 0x25 && doc.bytes[1] === 0x50 && doc.bytes[2] === 0x44 && doc.bytes[3] === 0x46);
  const workerText = isPdf ? (pdfText === undefined ? null : norm(pdfText)) : norm(htmlToText(new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(doc.bytes)));
  const findings: VerifiedFinding[] = [];
  let rejected = 0;
  for (const f of claimed) {
    const shapeOk = typeof f.type === "string" && /^[A-Z0-9]{1,10}$/.test(f.type) && Number.isInteger(f.count) && f.count >= 1 && f.count <= 24 && (f.included === "yes" || f.included === "no" || f.included === "unknown") && typeof f.quote === "string" && f.quote.length > 0 && f.quote.length <= 400;
    if (!shapeOk || (workerText !== null && !(isPdf ? workerText.includes(norm(f.quote)) : containsQuote(workerText, f.quote))) || !quoteNamesType(f.quote, f.type)) { rejected++; continue; }
    const supported = supportedBattery({ ...f, evidence: f.quote });
    if (supported.count === null) { rejected++; continue; }
    findings.push({ type: f.type, count: f.count, included: supported.included, quote: f.quote, confirmedByWorker: workerText === null ? "hash" : "text" });
  }
  return { findings, rejected };
}

export async function runCheck(client: SandboxClientLike, doc: WorkerDocument, opts: CheckOptions = {}): Promise<CheckResult> {
  const now = opts.now ?? Date.now;
  const mode = opts.mode ?? "auto";
  const deadline = opts.deadlineMs ?? 45_000;
  const t0 = now();
  const th = opts.testHosts ? { testHosts: opts.testHosts } : {};
  if (!checkPageUrl(doc.url, th) || !checkPageUrl(doc.finalUrl, th)) return { ok: false, reason: "bad_url" };
  const isPdf = doc.contentType === "application/pdf" || (doc.bytes[0] === 0x25 && doc.bytes[1] === 0x50 && doc.bytes[2] === 0x44 && doc.bytes[3] === 0x46);
  const isHtmlOrText = /^(text\/|application\/xhtml)/.test(doc.contentType);
  if (!isPdf && !isHtmlOrText) return { ok: false, reason: "unsupported_document" };

  const holder: { session: SandboxSessionLike | null } = { session: null };
  try {
    const run = async (): Promise<CheckResult> => {
      // Outbound is only needed to reach the manufacturer (direct) or the package registry (pypdf); the session is created with the
      // minimum the chosen path needs. Inbound is always off. No environment variables, no secrets, ever.
      const needsNet = mode !== "transfer" || isPdf;
      try {
        holder.session = await client.create({ name: `bni-check-${crypto.randomUUID().slice(0, 8)}`, allowInbound: false, allowOutbound: needsNet, ...(needsNet ? { allowDomains: egress(doc, isPdf, mode) } : {}), maxDurationMs: Math.max(60_000, deadline + 15_000), cpuCores: 1, memoryMb: 1024 });
      } catch (e) { try { opts.onError?.(e); } catch { /* monitoring only */ } return { ok: false, reason: "sandbox_unavailable" }; }
      const s: SandboxSessionLike = holder.session;
      await s.exec(["mkdir", "-p", DEPS], { timeoutMs: 5_000 });
      await s.writeFile(PARSER_PATH, PARSER_PY);

      let pypdfDir = "";
      if (isPdf) {
        const r = await s.exec(["python3", "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "--no-input", "--only-binary=:all:", "--target", DEPS, opts.pypdfSpec ?? PYPDF_PIN], { timeoutMs: 40_000 }).catch(() => null);
        if (r && r.exitCode === 0) pypdfDir = DEPS;
      }

      let used: "direct" | "transfer" = "transfer";
      let direct: Provenance["directAttempt"] = "not_tried";
      let parsed: ReturnType<typeof parseVmOutput> = null;
      const parse = async () => {
        const out = await s.exec(["python3", "-I", PARSER_PATH, DOC_PATH, ...(pypdfDir ? [pypdfDir] : [])], { timeoutMs: 25_000 });
        if (out.exitCode !== 0) return "parser_failed" as const;
        return parseVmOutput(out.stdout);
      };

      if (mode !== "transfer") {
        const dl = await s.exec(["curl", "--fail", "--silent", "--show-error", "--location", "--max-redirs", "3", "--proto", "=https", "--proto-redir", "=https", "--max-time", "12", "--max-filesize", String(6_000_000), "--output", DOC_PATH, "--", doc.url], { timeoutMs: 20_000 }).catch(() => null);
        if (!dl || dl.exitCode !== 0) {
          direct = `failed:${dl ? `curl_${dl.exitCode}` : "exec"}`;
        } else {
          const p = await parse();
          if (p === "parser_failed") return { ok: false, reason: "parser_failed" };
          if (p && p.sha256 === doc.sha256) { parsed = p; used = "direct"; direct = "ok"; }
          else direct = "hash_mismatch"; // a different document than the one the Worker holds: do not trust it, use the genuine bytes instead
        }
      }
      if (!parsed) {
        if (mode === "direct") return { ok: false, reason: "sandbox_unavailable" };
        await s.writeFile(DOC_PATH, doc.bytes);
        const p = await parse();
        if (p === "parser_failed") return { ok: false, reason: "parser_failed" };
        if (!p || p.sha256 !== doc.sha256 || p.bytes !== doc.bytes.length) return { ok: false, reason: "bad_parser_output" };
        parsed = p;
        used = "transfer";
      }
      if (!parsed) return { ok: false, reason: "bad_parser_output" };
      if (parsed.engine === "pdf-stdlib-fallback" && parsed.findings.length === 0) return { ok: false, reason: "unreadable_document" };

      const { findings, rejected } = confirmFindings(doc, parsed.findings);
      return {
        ok: true, findings, rejected, signals: parsed.signals,
        provenance: {
          url: doc.url, finalUrl: doc.finalUrl, sha256: doc.sha256, bytes: doc.bytes.length, retrievedAt: new Date(now()).toISOString(),
          mode: used, directAttempt: direct, parser: PARSER_VERSION, engine: parsed.engine, sessionId: s.id, vmMs: now() - t0,
        },
      };
    };
    const r = await withDeadline(run(), deadline);
    return r === "timeout" ? { ok: false, reason: "timeout" } : r;
  } catch (e) {
    try { opts.onError?.(e); } catch { /* monitoring never changes the result */ }
    return { ok: false, reason: "sandbox_unavailable" };
  } finally {
    // Always closed, on success, failure and timeout, with its own short bound so cleanup can never hang the caller.
    if (holder.session) { const s: SandboxSessionLike = holder.session; await withDeadline(s.close().catch(() => undefined), 8_000); }
  }
}
