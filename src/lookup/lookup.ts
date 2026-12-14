// Automatic online lookup for a gift whose box did not answer the battery question.
//   1. Azure OpenAI Responses + web search finds the page and proposes requirements with verbatim quotes.
//   2. The Worker fetches the cited page itself and checks that every quoted excerpt appears on it.
//   3. Only page-verified entries become manufacturer/listing facts; anything else is a qualified estimate.
// A model quote alone is never evidence. Nothing is applied for a non-exact product match.
import type { LookupFinding } from "../core";
import { LOOKUP_PROMPT, LOOKUP_SCHEMA } from "./schema";
import { DEFAULT_PAGE_LIMITS, fetchPage, type PageLimits } from "./page";

export interface LookupConfig {
  baseUrl: string;
  apiKey: string;
  deployment: string;
  /** Hard cap for the search call. */
  searchTimeoutMs: number;
  page?: PageLimits;
  fetchImpl?: typeof fetch;
}

export type LookupOutcome =
  | { ok: true; finding: LookupFinding | null; ms: number; why: string }
  | { ok: false; retryable: boolean; ms: number; why: string };

const norm = (s: string) =>
  s.toLowerCase().replace(/[×✕✖]/g, "x").replace(/[^a-z0-9]+/g, " ").replace(/\b(\d+) x (\d+)\b/g, "$1 x $2").trim();

export function outputText(payload: unknown): string | null {
  const p = payload as { output_text?: unknown; output?: unknown } | null;
  if (p && typeof p.output_text === "string") return p.output_text;
  if (!p || !Array.isArray(p.output)) return null;
  for (const item of p.output as Array<{ type?: string; content?: Array<{ type?: string; text?: unknown }> }>) {
    if (item?.type !== "message" || !Array.isArray(item.content)) continue;
    for (const c of item.content) if (c?.type === "output_text" && typeof c.text === "string") return c.text;
  }
  return null;
}

const asObj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const asList = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(asObj).filter((x): x is Record<string, unknown> => x !== null) : []);

const brandTokens = (name: string): string[] =>
  norm(name).split(" ").filter((t) => t.length >= 3).slice(0, 2);

/** Does the host look like the maker's own site? (brand word inside the host name) */
export function isMakerHost(host: string, productName: string, canonical: string | null): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return [...brandTokens(productName), ...(canonical ? brandTokens(canonical) : [])].some((t) => h.replace(/[^a-z0-9]/g, "").includes(t));
}

/** Pure step: given the model's claim and the fetched page text, decide what may be trusted. */
export function verifyClaim(
  claim: Record<string, unknown>,
  pageText: string | null,
  host: string,
  photoName: string,
  url: string | null = null,
  boxIdentifier: string | null = null,
): LookupFinding | null {
  if (claim["product_match"] !== "exact") return null;
  const page = pageText === null ? null : norm(pageText);
  const words = page === null ? "" : ` ${page} `;
  const onPage = (phrase: string) => !!phrase && words.includes(` ${phrase} `);
  // A matching name and genuine quote can still belong to a different edition.
  if (boxIdentifier) {
    const modelWords = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[‐‑–]/g, "-").replace(/[^\p{L}\p{N}-]+/gu, " ").trim();
    const model = modelWords(boxIdentifier);
    if (!model || !` ${modelWords(pageText ?? "")} `.includes(` ${model} `)) return null;
  }
  const inPage = (q: unknown) => typeof q === "string" && norm(q).length >= 8 && onPage(norm(q));

  const keepVerified = (list: Record<string, unknown>[]) => list.filter((e) => inPage(e["evidence"]));
  const batteries = asList(claim["batteries"]);
  const tools = asList(claim["tools"]);
  const items = asList(claim["other_items"]);
  const prep = asObj(claim["prep_evidence"]) ?? {};
  const flag = (k: string, ev: string) => (claim[k] === "yes" && inPage(prep[ev]) ? "yes" : "unknown");

  const vb = keepVerified(batteries), vt = keepVerified(tools), vi = keepVerified(items.filter((e) => e["included"] !== "yes")); // box contents are not requirements
  const charge = flag("charge_needed", "charge"), setup = flag("account_or_app_setup", "setup"), assembly = flag("assembly", "assemble");
  const anyVerified = vb.length + vt.length + vi.length > 0 || charge === "yes" || setup === "yes" || assembly === "yes";

  const canonicalRaw = typeof claim["product_name"] === "string" ? claim["product_name"] : null;
  const nameOnPage = canonicalRaw !== null && onPage(norm(canonicalRaw));
  const recognizedWords = norm(photoName).split(" ").filter((word) => word.length >= 2);
  const canonicalWords = new Set(norm(canonicalRaw ?? "").split(" "));
  // Maker pages often put the brand in the domain and omit it from the product title.
  const relatedName = nameOnPage && recognizedWords.length >= 2 && recognizedWords.every((word, i) =>
    canonicalWords.has(word) || (i === 0 && word.length >= 3 && isMakerHost(host, word, null))
  );
  const identityOnPage = !!boxIdentifier || onPage(norm(photoName)) || relatedName;
  const maker = claim["source_type"] === "manufacturer" && isMakerHost(host, photoName, nameOnPage ? canonicalRaw : null);

  if (anyVerified && !identityOnPage) return null;
  if (anyVerified) {
    return {
      source: maker ? "manufacturer" : "listing",
      host,
      url,
      canonicalName: nameOnPage ? canonicalRaw : null,
      extraction: { ...claim, model_or_identifier_if_visible: boxIdentifier ?? claim["model_or_identifier_if_visible"], batteries: vb, tools: vt, other_items: vi, charge_needed: charge, account_or_app_setup: setup, assembly, question_for_user: null,
        prep_evidence: { charge: charge === "yes" ? String(prep["charge"] ?? "") : "", setup: setup === "yes" ? String(prep["setup"] ?? "") : "", assemble: assembly === "yes" ? String(prep["assemble"] ?? "") : "" } },
    };
  }
  // Not verifiable on the page (blocked, JS-only, or the quote is not there): keep the claim only as a qualified guess,
  // and only the parts that say something. The core renders it as an estimate and keeps asking.
  const needItems = items.filter((e) => e["included"] !== "yes");
  if (batteries.length + tools.length + needItems.length === 0) return null;
  return {
    source: "estimate", host, canonicalName: null,
    extraction: { ...claim, batteries, tools, other_items: needItems, charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown", question_for_user: null, prep_evidence: { charge: "", setup: "", assemble: "" } },
  };
}

export function hostOf(url: string): string | null {
  try { const u = new URL(url); return u.hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
}

export async function lookupGift(cfg: LookupConfig, q: { name: string; identifier: string | null }): Promise<LookupOutcome> {
  const f = cfg.fetchImpl ?? fetch;
  const t0 = Date.now();
  const ms = () => Date.now() - t0;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), cfg.searchTimeoutMs);
  let claim: Record<string, unknown> | null = null;
  try {
    const res = await f(`${cfg.baseUrl.replace(/\/+$/, "")}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json", "api-key": cfg.apiKey },
      body: JSON.stringify({
        model: cfg.deployment, store: false, max_output_tokens: 1600,
        tools: [{ type: "web_search_preview" }],
        input: [
          { role: "system", content: LOOKUP_PROMPT },
          { role: "user", content: `Product: ${q.name}${q.identifier ? `\nModel: ${q.identifier}` : ""}\nFind what batteries, tools, charging, assembly or app setup this exact product needs.` },
        ],
        text: { format: { type: "json_schema", name: "product_requirements", strict: true, schema: LOOKUP_SCHEMA } },
      }),
      signal: ctl.signal,
    });
    if (!res.ok) { void res.body?.cancel(); return { ok: false, retryable: res.status === 429 || res.status >= 500, ms: ms(), why: `search_http_${res.status}` }; }
    const text = outputText(await res.json());
    if (!text) return { ok: true, finding: null, ms: ms(), why: "no_output" };
    try { claim = asObj(JSON.parse(text)); } catch { return { ok: true, finding: null, ms: ms(), why: "bad_json" }; }
  } catch (e) {
    return { ok: false, retryable: true, ms: ms(), why: (e as { name?: string })?.name === "AbortError" ? "search_timeout" : "search_network" };
  } finally {
    clearTimeout(timer);
  }
  if (!claim || claim["product_match"] !== "exact") return { ok: true, finding: null, ms: ms(), why: "no_exact_match" };

  const url = typeof claim["source_url"] === "string" ? claim["source_url"] : null;
  const host = url ? hostOf(url) : null;
  if (!url || !host) return { ok: true, finding: null, ms: ms(), why: "no_source_url" };

  const page = await fetchPage(url, cfg.page ?? DEFAULT_PAGE_LIMITS, f);
  const finalUrl = page.ok ? (page.finalUrl ?? url) : null;
  const finding = verifyClaim(claim, page.ok ? page.text : null, finalUrl ? hostOf(finalUrl) ?? host : host, q.name, finalUrl, q.identifier);
  return { ok: true, finding, ms: ms(), why: finding ? `${finding.source}${page.ok ? "" : `:page_${page.reason}`}` : "unverified_empty" };
}
