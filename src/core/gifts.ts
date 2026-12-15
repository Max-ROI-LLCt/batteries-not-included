import { componentRequirements, conflictingComponents, optionalPower, preserveComponentScope, reconcileBatteries } from "./battery-evidence";
import { normalizeBatteryType, normalizeItemName, normalizeName } from "./text";
import type { Extraction, Gift, PrepJob, Requirement, Resolution, Source, Tri } from "./types";

export const PREP_LABEL: Record<PrepJob, string> = {
  charge: "charge it",
  setup: "set up app/account",
  assemble: "assemble it",
};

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

function powerNotes(x: Extraction, previous: string[] = []): Pick<Gift, "optionalPowerNotes"> {
  const notes = [...new Set([...previous, ...x.batteries.filter(b => optionalPower(b.evidence)).map(b => b.evidence)])];
  return notes.length ? { optionalPowerNotes: notes.slice(-12) } : {};
}

export function buildRequirements(x: Extraction): Built {
  const requirements: Requirement[] = [];

  for (const b of reconcileBatteries(x.batteries.filter(row => !optionalPower(row.evidence)))) {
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
  const prep: [PrepJob, Tri][] = [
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
export function deriveQuestion(g: Pick<Gift, "identified" | "name" | "requirements">): string | null {
  if (g.requirements.some(r => r.evidence.startsWith(conflictingComponents))) return "The battery counts disagree. Can you check the component labels before buying?";
  if (!g.identified) {
    return "I couldn't tell what this is. Can you send a clearer photo of the front or the label?";
  }
  const lbl = (r: Requirement) => (r.kind === "battery" ? (r.name === "UNKNOWN" ? "the batteries" : `the ${r.name} batteries`) : `the ${r.name}`);
  for (const r of g.requirements.flatMap(componentRequirements)) {
    if (r.kind !== "battery" && r.kind !== "supply") continue;
    if (r.included === "unknown") return `Does the box say if ${lbl(r)} are included?`;
    if (r.included === "no" && r.count === null) {
      return r.kind === "battery"
        ? `How many ${r.name === "UNKNOWN" ? "batteries" : r.name} does it need? The compartment or label shows it.`
        : `Does the box say how many ${r.name} it needs?`;
    }
  }
  // A qualified guess is still a question: nothing printed backs it up yet.
  for (const r of g.requirements.flatMap(componentRequirements)) {
    if ((r.kind === "battery" || r.kind === "supply") && r.included === "no" && r.count !== null && r.resolution === "estimated") {
      return `I'm guessing ${r.count} ${r.name}, but nothing printed confirms it. A photo of the label would settle it.`;
    }
  }
  // Nothing about power was found at all: say what to send, in one line, and assume nothing.
  if (!g.requirements.some((r) => r.kind === "battery" || r.kind === "supply")) {
    return "If it needs batteries, send the back or side of the box. I haven't assumed anything.";
  }
  return null;
}

/** Normalise duplicated size keys that older clients persisted. A previously overwritten quote cannot be reconstructed. */
export function normalizeSavedGift(gift: Gift): Gift {
  const optional = gift.requirements.filter(r => r.kind === "battery" && r.source !== "user" && optionalPower(r.evidence));
  if (optional.length) {
    const notes = [...new Set([...(gift.optionalPowerNotes ?? []), ...optional.map(r => r.evidence)])];
    gift = { ...gift, optionalPowerNotes: notes.slice(-12), requirements: gift.requirements.filter(r => !optional.includes(r)) };
    gift.question = deriveQuestion(gift);
  }
  const seen = new Set<string>();
  const duplicates = new Set(gift.requirements.filter(r => {
    if (r.kind !== "battery") return false;
    if (seen.has(r.key)) return true;
    seen.add(r.key);
    return false;
  }).map(r => r.key));
  if (!duplicates.size) return gift;
  const requirements = gift.requirements.filter(r => !duplicates.has(r.key));
  for (const key of duplicates) {
    const rows = gift.requirements.filter(r => r.key === key);
    const comparable = rows.some(r => r.source === "user") ? rows.filter(r => r.source === "user") : rows;
    const specs = comparable.map(r => ({ type:r.name, count:r.count, included:r.included, evidence:r.evidence, source:r.source }));
    const [row] = reconcileBatteries(specs);
    if (!row) continue;
    const original = comparable.reduce((a,b) => rank(a.source) <= rank(b.source) ? a : b);
    requirements.push({ ...original, count:row.count, included:row.included, evidence:row.evidence,
      parts:row.parts, resolution:resolveConsumable(row.count,row.included,original.source,row.evidence) });
  }
  return { ...gift, requirements, question:deriveQuestion({...gift,requirements}) };
}

/** A gift whose power needs are not yet backed by anything confirmed: worth an automatic online lookup. */
export function needsLookup(g: Pick<Gift, "identified" | "requirements" | "lookup">): boolean {
  return g.identified && g.lookup === undefined && !g.requirements.some((r) => r.kind === "battery" && r.resolution === "confirmed");
}

export function newGift(number: number, eventId: string, x: Extraction): Gift {
  const { requirements } = buildRequirements(x);
  const gift: Gift = {
    id: `gift-${number}`,
    number,
    name: x.product_name ?? "Unidentified gift",
    identifier: x.model_or_identifier_if_visible,
    identified: x.identified,
    requirements,
    ...powerNotes(x),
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
    (r) => r.kind === "battery" && r.resolution === "confirmed",
  );
  if (newConfirmedBattery) {
    const newKeys = new Set(built.requirements.map((r) => r.key));
    reqs = reqs.filter(
      (r) => !(r.kind === "battery" && r.resolution !== "confirmed" && !newKeys.has(r.key)),
    );
  }

  for (const n of built.requirements) {
    // Records created by earlier versions can contain multiple rows with the same size key.
    if (n.kind === "battery" && n.resolution === "confirmed" && n.parts?.length &&
        reqs.filter(r => r.key === n.key).every(r => rank(r.source) <= rank(n.source))) {
      reqs = reqs.filter((r,i,all) => r.key !== n.key || i === all.findIndex(item => item.key === n.key));
    }
    const i = reqs.findIndex((r) => r.key === n.key);
    if (i === -1) {
      reqs.push(n);
      continue;
    }
    const old = reqs[i]!;
    if (rank(n.source) >= rank(old.source)) {
      // Don't let an equal-rank "unknown" overwrite a known value.
      if (n.resolution === "unknown" && !n.evidence.startsWith(conflictingComponents) && old.resolution !== "unknown" && rank(n.source) === rank(old.source)) {
        continue;
      }
      reqs[i] = { ...preserveComponentScope(old, n), done: old.done };
    }
  }

  for (const neg of built.negated) {
    const i = reqs.findIndex((r) => r.key === neg.key);
    if (i !== -1 && rank(neg.source) >= rank(reqs[i]!.source)) reqs.splice(i, 1);
  }

  const next: Gift = {
    ...gift,
    requirements: reqs,
    ...powerNotes(x, gift.optionalPowerNotes),
    identified: gift.identified || x.identified,
    name: canonicalName ?? (!gift.identified && x.identified && x.product_name ? x.product_name : gift.name),
    identifier: gift.identifier ?? x.model_or_identifier_if_visible,
    estimatedPrepMinutes: x.estimated_prep_minutes ?? gift.estimatedPrepMinutes,
    question: null,
  };
  next.question = x.question_for_user ?? deriveQuestion(next);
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
    reqs = reqs.filter((r) => !(r.kind === "battery" && r.resolution !== "confirmed" && !newKeys.has(r.key)));
  }
  for (const n of built) {
    const i = reqs.findIndex((r) => r.key === n.key);
    if (i === -1) { reqs.push(n); changes.push({ type: n.name, before: null, after: describe(n), same: false }); continue; }
    const old = reqs[i]!;
    if (rank(n.source) < rank(old.source)) { changes.push({ type: n.name, before: describe(old), after: describe(old), same: true }); continue; } // the user's word stands
    const scoped = preserveComponentScope(old,n);
    const same = old.count === scoped.count && old.included === scoped.included && old.resolution === scoped.resolution;
    reqs[i] = { ...scoped, done: old.done };
    changes.push({ type: n.name, before: describe(old), after: describe(reqs[i]!), same });
  }
  const next: Gift = { ...gift, ...powerNotes(blank, gift.optionalPowerNotes), requirements: reqs };
  next.question = deriveQuestion(next);
  return { gift: next, changes };
}
