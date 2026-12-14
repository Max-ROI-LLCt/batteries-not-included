import type { StagedResearch } from "./staged";
import type { Discover } from "./catalog";
import { reconcileBatteries } from "../core/battery-evidence";
import { parseExtraction } from "../core/extraction";
import type { LookupFinding } from "../core/types";
import type { LookupOutcome, ResearchDocument } from "./lookup";

export type Search = (name: string, identifier: string | null, recovery?: string, document?: ResearchDocument, readDocument?: boolean, listingUrl?: string) => Promise<LookupOutcome>;

export function researchIssue(outcome:LookupOutcome):import("../core/types").ResearchIssue | undefined {
  if (outcome.ok && hasSourcedRequirement(outcome.finding)) return;
  if (outcome.identity) return "facts";
  if (outcome.why==="budget") return "budget";
  if (!outcome.ok) return "service";
  const stages=outcome.stages ?? [];
  if(stages.includes("edition_bound") || outcome.why==="document_unresolved") return "facts";
  if(stages.includes("edition_unverified") || outcome.choices?.length) return "edition";
  return "sources";
}

/** Count a sourced requirement independently of a verified identity or manual URL. */
export function hasSourcedRequirement(f?: LookupFinding | null): boolean {
  if (!f || f.source === "estimate") return false;
  const parsed = parseExtraction(f.extraction);
  if (parsed.ok) {
    const x = parsed.value;
    if (f.powerChoice || Object.keys(f.absent ?? {}).length || (f.advice && f.url) || x.tools.length || x.other_items.length ||
      x.batteries.some(b => b.count !== null || b.included !== "unknown") ||
      [x.assembly, x.charge_needed, x.account_or_app_setup].includes("yes")) return true;
  }
  return hasSourcedRequirement(f.supplement);
}

function needsMore(f: LookupFinding | null): boolean {
  if (!f || f.source === "estimate") return true;
  if (f.powerChoice && f.advice) return false;
  const parsed = parseExtraction(f.extraction);
  if (!parsed.ok) return true;
  const x = parsed.value;
  const batteries = reconcileBatteries(x.batteries);
  const prepFound = x.tools.length > 0 || [x.assembly, x.charge_needed, x.account_or_app_setup].includes("yes");
  if (batteries.some(row => row.count === null || row.included === "unknown")) return true;
  if (!prepFound && batteries.some(row => row.parts?.length || row.included === "no" && f.source === "listing")) return true;
  if (!batteries.length && !f.absent?.batteries) return true;
  return !Object.keys(f.absent ?? {}).length && !batteries.length && !prepFound && !x.other_items.length;
}

// Retain the bounded evidence chain when another reader contributes a source.
function appendFinding(prior:LookupFinding,extra:LookupFinding,slots=6):LookupFinding {
  if(slots===1)return {...prior,supplement:undefined};
  return {...prior,supplement:prior.supplement ? appendFinding(prior.supplement,extra,slots-1) : extra};
}

/** Each Azure attempt requires its own durable budget unit, including a reformulated search. */
export async function researchGift(name: string, model: string | null, search: Search | StagedResearch, budget: () => Promise<boolean>, now = Date.now, followup = false, listingUrl?: string, category?: import("../core").ProductCategory, discover?: Discover, previousHosts: readonly string[] = [], context?: {publisherPage?: {url:string}; noPackaging?:boolean; researchFacets?:string[]}): Promise<LookupOutcome> {
  const start = now();
  let best: LookupOutcome = { ok: false, retryable: false, ms: 0, why: "budget" };
  let recovery = followup ? "Find another source, preferably the exact instruction manual." : "";
  if (followup && context?.noPackaging) recovery += " The shopper has no packaging. Use published sources.";
  if (followup && context?.researchFacets?.length) recovery += " Check " + context.researchFacets.join(", ") + ".";
  const misses = new Set<string>();
  if (followup) for (const host of previousHosts.slice(-4)) if (/^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(host)) misses.add(host);
  if (misses.size) recovery += " Earlier attempts could not verify requirements at " + [...misses].join(", ") +
    ". Try the manual publisher, authorized distributor or a different exact-edition listing.";
  const usage: NonNullable<LookupOutcome["usage"]> = { inputTokens: 0, outputTokens: 0, searchCalls: 0 };
  let identity = model;
  const stages: string[] = [];
  let attempts = 0;
  let metered = false;
  let document: ResearchDocument | undefined;
  const lead = discover && await discover({name, model, followup, listingUrl, category,publisherUrl:context?.publisherPage?.url});
  if (lead && lead.stage !== "no_catalog") {
    stages.push(lead.stage);
    if (lead.fetchFailure) stages.push("fetch_" + lead.fetchFailure);
    if (lead.choices?.length) return {ok:true, finding:null, choices:lead.choices, why:lead.stage, attempts:0, stages, ms:now()-start};
    name = lead.name ?? name;
    identity = lead.model ?? identity;
    document = lead.document;
    if (lead.finding) {
      best = {ok:true, finding:lead.finding, why:lead.stage, ms:now()-start};
      const first = parseExtraction(lead.finding.extraction);
      const powered = first.ok && reconcileBatteries(first.value.batteries).some(b => b.count !== null);
      // The exact manual still matters when demo cells are supplied. Reading that
      // instruction can settle first use while retail replacement inclusion stays unknown.
      const readBoth = !!lead.finding.supplement;
      const settled = !needsMore(lead.finding) || powered && readBoth &&
        (!needsMore(lead.finding.supplement!) || /replace.*demo/i.test(lead.finding.supplement!.advice ?? ""));
      const other = readBoth && parseExtraction(lead.finding.supplement!.extraction);
      const corroborated = first.ok && other && other.ok && other.value.tools.length > 0 &&
        reconcileBatteries(first.value.batteries).some(a => a.count !== null && a.included !== "unknown" &&
          reconcileBatteries(other.value.batteries).some(b => b.type === a.type && b.count === a.count && b.parts?.length &&
            (b.included === "unknown" || b.included === a.included)));
      if (!lead.remaining && !followup && (settled || corroborated)) return {...best, identity:lead.identity, attempts:0, stages};
    }
  }
  if (typeof search !== "function") {
    const result = await search.run({name, model:identity, recovery, followup, seed:document, listingUrl},budget);
    const prior = best.ok ? best.finding : null;
    const extra = result.ok ? result.finding : null;
    const finding = prior && extra ? appendFinding(prior,extra) : prior ?? extra;
    const combined = {identity:lead?.identity,ms:now()-start,stages:[...stages,...(result.stages ?? [])],missedHosts:[...new Set([...misses,...(result.missedHosts ?? [])])].slice(-4)};
    return finding ? {...result,...combined,ok:true,finding} : {...result,...combined};
  }
  // A retrieved manual gets one interpretation call. Leave the second paid unit for a
  // subsequent recovery turn. On an explicit retry, look outside an already-read document.
  if (followup && lead?.finding) document = undefined;
  const maxCalls = lead?.document ? 1 : 2;
  for (let attempt = 0; attempt < maxCalls; attempt++) {
    if (!(await budget())) break;
    const result = await search(name, identity, [category && category !== "other" ? "Visible product category: " + category + "." : "", recovery].filter(Boolean).join(" "), document, attempt === 0, listingUrl);
    // A maker's catalog can omit its brand from the product title. Bind the verified
    // interpretation to the same publisher document, never to another search result.
    const fromMaker = document && [lead?.finding,lead?.finding?.supplement].some(
      f => f?.source === "manufacturer" && f.url === document!.url);
    if (fromMaker && result.ok && result.finding?.source === "listing" && result.finding.url === document?.url) {
      result.finding = {...result.finding, source:"manufacturer"};
      result.why = "manufacturer";
    }
    if (result.triedHost && /^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(result.triedHost) &&
        (!result.ok || !result.finding || result.finding.source === "estimate")) misses.add(result.triedHost);
    attempts++;
    stages.push(result.why);
    if (result.usage) {
      metered = true;
      usage.inputTokens += result.usage.inputTokens;
      usage.outputTokens += result.usage.outputTokens;
      usage.searchCalls = usage.searchCalls === null || result.usage.searchCalls === null ? null : usage.searchCalls + result.usage.searchCalls;
    }
    const previousFinding = best.ok ? best.finding : null;
    if (result.ok && result.finding && result.finding.source !== "estimate" && previousFinding && previousFinding.source !== "estimate") {
      best = { ...result, finding: appendFinding(previousFinding,result.finding) };
      break;
    }
    if (!previousFinding || (result.ok && result.finding && result.finding.source !== "estimate")) best = result;
    if (!identity && result.ok && result.finding && result.finding.source !== "estimate") {
      const verified = parseExtraction(result.finding.extraction);
      if (verified.ok) identity = verified.value.model_or_identifier_if_visible;
    }
    document = result.ok ? result.document : undefined;
    if (result.ok && !document && !needsMore(result.finding)) break;
    if ((!result.ok && !result.retryable) || now() - start >= 12_000) break;
    const previous = result.triedHost ?? (result.ok ? result.finding?.host : null);
    const partial = previousFinding ?? (result.ok ? result.finding : null);
    const parsed = partial && parseExtraction(partial.extraction);
    const missing = parsed?.ok ? parsed.value.batteries.filter(row => row.count === null || row.included === "unknown").map(row => row.type + " count and inclusion").join(", ") : "";
    recovery = `The first search did not settle the requirements. Search by maker, family, edition, distinguishing features and model; look for an instruction manual PDF, installation section or exact retailer specification. Check each powered component, inclusion and required tools. ${missing ? "Unresolved: " + missing : ""} ${previous ? "Try a different source than " + previous : ""}`;
  }
  return { ...best, identity:lead?.identity, missedHosts:[...misses].slice(-4), usage: metered ? usage : undefined, attempts, stages, ms: now() - start };
}
