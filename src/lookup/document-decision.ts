// A reader can select an edition-bound publisher statement. Only the original
// statement reaches the household, and observations alone cannot add purchases.
import type { LookupFinding } from "../core/types";
import type { ResearchDocument } from "./lookup";

function citation(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\\n/g, " ").replace(/\s+/g, " ")
    .trim().replace(/^["“]([\s\S]+)["”]$/, "$1").trim().replace(/[.!]$/, "");
}

function sentences(fields: string[]): string {
  return fields.map(field => field.charAt(0).toUpperCase() + field.slice(1).replace(/[.!]+$/, "") + ".").join(" ");
}

export function selectedSpecifications(doc: ResearchDocument, claims: unknown): string[] {
  if (!doc.editionBound || !doc.editionName || !Array.isArray(claims)) return [];
  const citations = new Set(claims.slice(0, 8)
    .filter((value): value is string => typeof value === "string" && value.length <= 320).map(citation));
  return (doc.specifications ?? []).filter(line => {
    const text = citation(line);
    // The parser may have introduced a delimiter between a publisher label and its value.
    return [text, text.replace(": ", " "), text.replace(": ", "")].some(form => citations.has(form));
  }).slice(0, 3);
}

export function documentDecision(doc: ResearchDocument, claim: Record<string, unknown>, finding: LookupFinding | null): LookupFinding | null {
  if (doc.referenceMarket) return null;
  if (claim.product_match !== "exact") return finding;
  const citations = [claim.answer_evidence, claim.operating_instructions].flatMap(item => Array.isArray(item) ? item : []);
  const fields = selectedSpecifications(doc, citations);
  if (!fields.length) return finding;
  const note = sentences(fields);
  if (finding && finding.source !== "estimate") {
    if (finding.advice?.includes(note)) return finding;
    return { ...finding, advice: [finding.advice, note].filter(Boolean).join(" ") };
  }
  return {
    source: doc.publisherSource ?? "listing",
    host: new URL(doc.url).hostname,
    url: doc.url,
    canonicalName: doc.editionName ?? null,
    advice: note,
    extraction: {
      identified: true, product_name: doc.editionName, model_or_identifier_if_visible: null,
      batteries: [], tools: [], other_items: [], charge_needed: "unknown", assembly: "unknown",
      account_or_app_setup: "unknown", estimated_prep_minutes: null, question_for_user: null,
    },
  };
}

export function regionalSpecification(doc: ResearchDocument): string | undefined {
  const region = doc.referenceMarket;
  if (!region || doc.publisherSource !== "manufacturer" || !doc.editionBound || !doc.editionName) return;
  const facts = (doc.specifications ?? []).filter(field => field.length <= 160 && !/[<>@]|https?:/i.test(field));
  if (!facts.length) return;
  const listing = region === "UK" ? "The UK listing" : "The listing for " + (new Intl.DisplayNames(["en"], {type:"region"}).of(region) ?? region);
  for (const fact of facts) {
    const battery = /^batteries included: ([1-9]\d?)\s*[x×]\s*(AAAA|AAA|AA|9V|CR\d{4})$/i.exec(fact);
    if (battery) {
      const unit = battery[1] === "1" ? "battery" : "batteries";
      return `${listing} includes ${battery[1]} ${battery[2]!.toUpperCase()} ${unit}.`;
    }
    if (/^battery pack: built[- ]in(?:$|[,.;])/i.test(fact)) return listing + " specifies a built-in battery pack.";
  }
  const priority = (field: string) => /^batteries included|^battery (?:type|pack):|^power (?:source|supply):/i.test(field) ? 0 : 1;
  return listing + " gives these details. " + sentences([...facts].sort((a, b) => priority(a) - priority(b)).slice(0, 2));
}
