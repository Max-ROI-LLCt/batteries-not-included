import { reconcileBatteries } from "./battery-evidence";
import { normalizeBatteryType, normalizeItemName, normalizeName } from "./text";
import type { HouseholdState, Extraction, Gift, PrepJob, Requirement, Resolution, Source, Tri } from "./types";

export const PREP_LABEL: Record<PrepJob, string> = {
  install: "install the batteries",
  firmware: "update the firmware before first use",
  charge: "charge it",
  setup: "set up app/account",
  assemble: "assemble it",
};

export function prepLabel(row:Requirement):string {
  if (row.name === "install" && row.resolution === "confirmed" && /\badult assembly required for battery installation\b/i.test(row.evidence))
    return "have an adult install the batteries";
  if(row.name==="assemble" && row.resolution==="confirmed" && /\badult assembly (?:is )?required\b/i.test(row.evidence))
    return "have an adult assemble it";
  return PREP_LABEL[row.name as PrepJob];
}

/** Higher wins when a follow-up disagrees with what is already recorded. */
const SOURCE_RANK: Record<Source, number> = {
  user: 6,
  manufacturer: 5,
  photo_text: 4,
  listing: 3,
  estimate: 2,
  unknown: 1,
};
export const rank = (s: Source): number => SOURCE_RANK[s];

function resolveConsumable(
  count: number | null,
  included: Tri,
  source: Source,
  evidence: string,
): Resolution {
  // Unknown is not zero: an unknown inclusion, or an unknown count for something
  // we must buy, can never be "confirmed".
  if (included === "unknown" || (included === "no" && count === null)) return "unknown";
  if (source === "unknown") return "unknown";
  if (source === "estimate" || !evidence) return "estimated";
  return "confirmed";
}

function defaultSource(declared: Source | undefined, evidence: string): Source {
  return declared ?? (evidence ? "photo_text" : "estimate");
}

export interface Built {
  requirements: Requirement[];
  /** Prep jobs the extraction says are NOT needed, with the strength of that claim. */
  negated: { key: string; source: Source }[];
}

export function buildRequirements(x: Extraction): Built {
  const requirements: Requirement[] = [];

  for (const b of reconcileBatteries(x.batteries,x.componentPowerSection)) {
    const name = normalizeBatteryType(b.type);
    const source = defaultSource(b.source, b.evidence);
    requirements.push({
      key: `battery:${name}`,
      ...(b.parts ? { parts: b.parts } : {}),
      kind: "battery",
      name,
      count: b.count,
      included: b.included,
      source,
      evidence: b.evidence,
      resolution: resolveConsumable(b.count, b.included, source, b.evidence),
      done: false,
    });
  }

  for (const o of x.other_items) {
    const name = normalizeItemName(o.name);
    const source = defaultSource(o.source, o.evidence);
    requirements.push({
      key: `supply:${name}`,
      kind: "supply",
      name,
      count: o.count,
      included: o.included,
      source,
      evidence: o.evidence,
      resolution: resolveConsumable(o.count, o.included, source, o.evidence),
      done: false,
    });
  }

  for (const t of x.tools) {
    const name = normalizeItemName(t.name);
    const source = defaultSource(t.source, t.evidence);
    requirements.push({
      key: `tool:${name}`,
      kind: "tool",
      name,
      count: null,
      included: "no",
      source,
      evidence: t.evidence,
      resolution: source === "estimate" || source === "unknown" || !t.evidence ? "estimated" : "confirmed",
      done: false,
    });
  }

  const negated: Built["negated"] = [];
  const prep: [Exclude<PrepJob, "install">, Tri][] = [
    ["charge", x.charge_needed],
    ["setup", x.account_or_app_setup],
    ["assemble", x.assembly],
  ];
  for (const [job, flag] of prep) {
    const evidence = x.prep_evidence?.[job] ?? "";
    const key = `prep:${job}`;
    if (flag === "no") {
      negated.push({ key, source: evidence ? "photo_text" : "estimate" });
      continue;
    }
    const source: Source = flag === "unknown" ? "unknown" : evidence ? "photo_text" : "estimate";
    requirements.push({
      key,
      kind: "prep",
      name: job,
      count: null,
      included: flag, // yes = needed; unknown = unresolved
      source,
      evidence,
      resolution: flag === "unknown" ? "unknown" : evidence ? "confirmed" : "estimated",
      done: false,
    });
  }
  return { requirements, negated };
}

/** Questions the core can always ask without the model. */
export function batteryDisputed(r:Requirement):boolean {
  return r.kind==="battery" && (r.conflictSources!==undefined || r.evidence==="The published battery specifications disagree.");
}
/** Compare the component supply statements against a second breakdown or a whole-kit claim. */
export function componentDisagreement(a:Requirement,b:Requirement):boolean {
  return a.parts?.some(part=>{
    if(!part.included)return false;
    const peer=b.parts?.find(p=>p.name.toLowerCase()===part.name.toLowerCase());
    const supply=peer?.included && peer.included!=="unknown" ? peer.included : b.included;
    return (part.included!=="unknown" && supply!=="unknown" && supply!==part.included) || (peer!==undefined && peer.count!==part.count);
  }) ?? false;
}
// Some kits ship the cells for one load and omit the same size for another.
export function componentRequirements(r:Requirement):Requirement[] {
  if(r.kind!=="battery" || r.included!=="unknown" || !r.parts?.length ||
     r.parts.some(p=>p.included===undefined) || r.parts.reduce((n,p)=>n+p.count,0)!==r.count ||
     new Set(r.parts.map(p=>p.included)).size<2 || batteryDisputed(r))return [r];
  return r.parts.map(part=>({...r,key:r.key+":"+part.name.toLowerCase(),count:part.count,
    included:part.included!,parts:[part],resolution:resolveConsumable(part.count,part.included!,r.source,r.evidence)}));
}
export function deriveQuestion(g: Pick<Gift, "identified" | "name" | "requirements" | "noPackaging" | "verifiedAbsences" | "identifier" | "powerChoice">): string | null {
  if(g.requirements.some(batteryDisputed))return "The published battery specifications disagree. I’ve left the quantity open on your shopping list.";

  if (!g.identified) {
    return "I couldn't tell what this is. Can you send a clearer photo of the front or the label?";
  }
  const lbl = (r: Requirement) => (r.kind === "battery" ? (r.name === "UNKNOWN" ? "the batteries" : `the ${r.name} batteries`) : `the ${r.name}`);
  for (const r of g.requirements.flatMap(componentRequirements)) {
    if (r.kind !== "battery" && r.kind !== "supply") continue;
    if (g.identifier && r.included === "unknown") return `The sources I checked for model ${g.identifier} don’t say whether ${lbl(r)} are included.`;
    if (g.noPackaging && (r.included === "unknown" || r.count === null)) return "The published details are still unclear. A model number on the gift could narrow the search.";
    if (r.included === "unknown") return `I haven't verified whether ${lbl(r)} are included. A model number or listing could help.`;
    if (r.included === "no" && r.count === null) {
      return r.kind === "battery"
        ? `How many ${r.name === "UNKNOWN" ? "batteries" : r.name} does it need? The compartment or label shows it.`
        : `Do you have a model number or listing for the ${r.name} quantity?`;
    }
  }
  // A qualified guess is still a question: nothing printed backs it up yet.
  for (const r of g.requirements) {
    if ((r.kind === "battery" || r.kind === "supply") && r.included === "no" && r.count !== null && r.resolution === "estimated") {
      return `I'm guessing ${r.count} ${r.name}, but nothing printed confirms it. A photo of the label would settle it.`;
    }
  }
  // Nothing about power was found at all: say what to send, in one line, and assume nothing.
  if (!g.requirements.some((r) => r.kind === "battery" || r.kind === "supply")) {
    if (g.requirements.some(r => r.kind === "prep" && r.included === "yes" && r.resolution === "confirmed")) return null;
    if (g.verifiedAbsences?.batteries || g.powerChoice) return null;
    if (g.identifier) return "I checked model " + g.identifier + ". A different listing for this edition could help.";
    if (g.noPackaging) return "A model number on the gift could narrow the search.";
    return "A model number or a photo of the label on the gift could help. I haven't assumed anything.";
  }
  return null;
}

/** A gift whose power needs are not yet backed by anything confirmed: worth an automatic online lookup. */
export function needsLookup(g: Pick<Gift, "identified" | "requirements" | "lookup">): boolean {
  const battery = g.requirements.filter(r => r.kind === "battery");
  return g.identified && g.lookup === undefined && (!battery.length || battery.some(r => r.resolution !== "confirmed" || r.count === null));
}

export function newGift(number: number, eventId: string, x: Extraction): Gift {
  const { requirements } = buildRequirements(x);
  const gift: Gift = {
    id: `gift-${number}`,
    number,
    category: x.product_category,
    name: x.product_name ?? "Unidentified gift",
    identifier: x.model_or_identifier_if_visible,
    identified: x.identified,
    requirements,
    estimatedPrepMinutes: x.estimated_prep_minutes,
    question: null,
    createdByEvent: eventId,
  };
  gift.question = x.question_for_user ?? deriveQuestion(gift);
  return gift;
}

/**
 * Merge a follow-up extraction into an existing gift. Requirements are matched by key and
 * replaced (never added) when the new evidence is at least as strong, so nothing is double
 * counted. Weaker or unknown follow-up data never erases stronger recorded data. `done`
 * flags on prep jobs are preserved across replacement.
 */
export function mergeIntoGift(gift: Gift, x: Extraction, canonicalName: string | null = null): Gift {
  const built = buildRequirements(x);
  let reqs = gift.requirements.map((r) => ({ ...r }));

  // A confirmed battery in the follow-up supersedes earlier guesses/unknowns for other types
  // (e.g. a guessed AA replaced by a printed AAA) so the guess is not counted as well.
  const newConfirmedBattery = built.requirements.some(
    (r) => r.kind === "battery" && (r.resolution === "confirmed" || (r.count !== null && r.source !== "estimate" && r.source !== "unknown")),
  );
  if (newConfirmedBattery) {
    const newKeys = new Set(built.requirements.map((r) => r.key));
    reqs = reqs.filter(
      (r) => !(r.kind === "battery" && r.resolution !== "confirmed" && !batteryDisputed(r) && !newKeys.has(r.key)),
    );
  }

  for (const n of built.requirements) {
    const sameKey = reqs.filter(r => r.key === n.key);
    if (sameKey.length > 1 && sameKey.every(r => rank(r.source) <= rank(n.source)) && n.resolution === "confirmed") {
      reqs = reqs.filter(r => r.key !== n.key || r === sameKey[0]);
    }
    const i = reqs.findIndex((r) => r.key === n.key);
    if (i === -1) {
      reqs.push(n);
      continue;
    }
    const old = reqs[i]!;
    if(batteryDisputed(old) && rank(n.source)<=rank(old.source))continue;
    if (rank(n.source) >= rank(old.source)) {
      const revisesSupply=componentDisagreement(n,old);
      if (!revisesSupply && n.parts && n.count === old.count && n.included === "unknown" && old.resolution === "confirmed") old.parts = n.parts;
      // Don't let an equal-rank "unknown" overwrite a known value.
      if (!revisesSupply && n.resolution === "unknown" && old.resolution === "confirmed" && (rank(n.source) === rank(old.source) || (n.count === old.count && n.included === "unknown"))) {
        continue;
      }
      reqs[i] = { ...n, done: old.done, ...(old.demoReplacement && n.source==="manufacturer" && n.count===old.count && n.included==="yes" ? {demoReplacement:old.demoReplacement} : {}) };
    }
  }

  for (const neg of built.negated) {
    const i = reqs.findIndex((r) => r.key === neg.key);
    if (i !== -1 && rank(neg.source) >= rank(reqs[i]!.source)) reqs.splice(i, 1);
  }

  const next: Gift = {
    ...gift,
    requirements: reqs,
    identified: gift.identified || x.identified,
    name: canonicalName ?? (!gift.identified && x.identified && x.product_name ? x.product_name : gift.name),
    identifier: gift.identifier ?? x.model_or_identifier_if_visible,
    estimatedPrepMinutes: x.estimated_prep_minutes ?? gift.estimatedPrepMinutes,
    question: null,
  };
  if (next.verifiedAbsences) {
    next.verifiedAbsences = { ...next.verifiedAbsences };
    for (const row of next.requirements) {
      if (row.kind === "battery") delete next.verifiedAbsences.batteries;
      if (row.kind === "tool") delete next.verifiedAbsences.tools;
      if (row.kind === "prep" && row.included === "yes") delete next.verifiedAbsences[row.name as keyof typeof next.verifiedAbsences];
    }
  }
  next.question = next.noPackaging ? deriveQuestion(next) : x.question_for_user ?? deriveQuestion(next);
  return next;
}

/** Same product? Used to tell a follow-up photo from a different gift, and to flag likely duplicates. */
export function sameProduct(g: Gift, x: Extraction): boolean {
  if (!g.identified || !x.identified || !x.product_name) return false;
  if (g.identifier && x.model_or_identifier_if_visible) {
    return normalizeName(g.identifier) === normalizeName(x.model_or_identifier_if_visible);
  }
  return normalizeName(g.name) === normalizeName(x.product_name);
}

export interface BatteryChange { type: string; before: string | null; after: string; same: boolean }

const describe = (r: Requirement) => `${r.count === null ? "?" : r.count} ${r.included === "yes" ? "included" : r.included === "no" ? "not included" : "unclear"}`;

/**
 * Applies sandbox-verified battery statements from the maker's document to a gift. Only batteries are touched: no prep job is
 * created or cleared, no tool or supply changes. A user's own statement outranks the document. Replaces by key, so nothing is double counted.
 */
export function applyManufacturerBatteries(gift: Gift, items: Array<{ type: string; count: number; included: Tri; quote: string }>): { gift: Gift; changes: BatteryChange[] } {
  const blank: Extraction = {
    product_name: gift.name, model_or_identifier_if_visible: gift.identifier, identified: gift.identified, batteries: items.map((i) => ({ type: i.type, count: i.count, included: i.included, evidence: i.quote, source: "manufacturer" as const })),
    tools: [], other_items: [], charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown", estimated_prep_minutes: null, question_for_user: null,
  };
  const built = buildRequirements(blank).requirements.filter((r) => r.kind === "battery");
  let reqs = gift.requirements.map((r) => ({ ...r }));
  const changes: BatteryChange[] = [];
  const newKeys = new Set(built.map((r) => r.key));
  // A confirmed battery from the maker supersedes unconfirmed guesses of other types (e.g. a guessed AA when the box takes AAA).
  if (built.some((r) => r.resolution === "confirmed")) {
    reqs = reqs.filter((r) => !(r.kind === "battery" && r.resolution !== "confirmed" && !batteryDisputed(r) && !newKeys.has(r.key)));
  }
  for (const n of built) {
    const sameKey = reqs.filter(r => r.key === n.key);
    if (sameKey.length > 1 && sameKey.every(r => rank(r.source) <= rank(n.source)) && n.resolution === "confirmed") {
      reqs = reqs.filter(r => r.key !== n.key || r === sameKey[0]);
    }
    const i = reqs.findIndex((r) => r.key === n.key);
    if (i === -1) { reqs.push(n); changes.push({ type: n.name, before: null, after: describe(n), same: false }); continue; }
    const old = reqs[i]!;
    if(batteryDisputed(old) && rank(n.source)<=rank(old.source))continue;
    if (rank(n.source) < rank(old.source)) { changes.push({ type: n.name, before: describe(old), after: describe(old), same: true }); continue; } // the user's word stands
    if (n.included === "unknown" && old.resolution === "confirmed") continue;
    const same = old.count === n.count && old.included === n.included && old.resolution === "confirmed";
    reqs[i] = { ...n, done: old.done, ...(old.demoReplacement && n.source==="manufacturer" && n.count===old.count && n.included==="yes" ? {demoReplacement:old.demoReplacement} : {}) };
    changes.push({ type: n.name, before: describe(old), after: describe(n), same });
  }
  const next: Gift = { ...gift, requirements: reqs };
  if (next.verifiedAbsences && next.requirements.some(r => r.kind === "battery")) { next.verifiedAbsences = { ...next.verifiedAbsences }; delete next.verifiedAbsences.batteries; }
  next.question = deriveQuestion(next);
  return { gift: next, changes };
}


/** Release 0.11 accepted multiple same-size rows from one photo. Collapse old receipts
 * before any board or text arithmetic, even when the first subsequent request is SHOP. */
export function reconcileStoredHousehold(state: HouseholdState): HouseholdState {
  for (const g of state.gifts) {
    const seen = new Set<string>();
    g.requirements = g.requirements.filter(row => {
      if (row.kind !== "battery") return true;
      if (seen.has(row.key)) return false;
      seen.add(row.key);
      const siblings = g.requirements.filter(r => r.key === row.key);
      if (siblings.length < 2) return true;
      const trusted = siblings.filter(r => r.source === "user");
      if (trusted.length === 1) Object.assign(row, trusted[0]);
      else if (!siblings.every(r => r.count === row.count && r.included === row.included)) {
        Object.assign(row, { count: null, included: "unknown", resolution: "unknown", source: "unknown", evidence: "" });
        g.question = "I need to verify the battery total across the parts of this gift. Ask me to look it up again.";
        if (state.pending?.giftId === g.id) state.pending.question = g.question;
      }
      return true;
    });
  }
  return state;
}
