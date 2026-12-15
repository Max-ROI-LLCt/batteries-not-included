import { normalizeBatteryType } from "./text";
import type { BatterySpec, Requirement } from "./types";

const normalized = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const conflictingComponents = "Component and whole-product battery evidence needs verification.";
function disagreement(passages: string[]): string {
  const distinct = [...new Set(passages.filter(Boolean))];
  return [conflictingComponents, ...distinct].join(" ").slice(0, 400);
}

const numbers = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];

function printedCount(row: BatterySpec): boolean {
  if (row.count === null) return false;
  const size = normalizeBatteryType(row.type);
  if (!/^[A-Z0-9]+$/.test(size)) return false;
  const tokens = [String(row.count), numbers[row.count]].filter(Boolean);
  const count = "(?:" + tokens.join("|") + ")";
  return new RegExp("\\b" + count + "(?: +" + count + ")? +(?:x +)?(?:alkaline +)?" + size + "\\b", "i").test(normalized(row.evidence).replace(/(\d)\s*[×x]\s*/gi, "$1 "));
}

/** Older extractions supplied only the quoted sentence. Keep explicit quantities bound to its named subject. */
export function printedComponent(quote: string): string | undefined {
  const subject = /^(?:the )?([a-z][a-z0-9 -]{1,45}?) (?:requires?|uses?|takes?|needs?) (?:\(|[1-9]|one |two |three |four |five |six |seven |eight |nine |ten )/i.exec(quote)?.[1];
  if (!subject || /^(?:this |each |every |product$|unit$|device$|toy$|kit$|set$|batteries$|battery$)/i.test(subject)) return;
  return subject.trim();
}

/** A component confirmation cannot silently replace a confirmed whole-product breakdown. */
export function preserveComponentScope(previous: Requirement, received: Requirement): Requirement {
  if (!previous.parts?.length || received.kind !== "battery" || received.source === "user") return received;
  const names = new Set(previous.parts.map(p => normalized(p.name)));
  const subject = printedComponent(received.evidence);
  if (!received.parts?.length && subject && names.has(normalized(subject))) {
    const part = previous.parts.find(p => normalized(p.name) === normalized(subject))!;
    if (part.count === received.count && (received.included === "unknown" || part.included === received.included)) return previous;
  } else if (previous.count === received.count &&
             (received.included === "unknown" || received.included === previous.included) &&
             !received.parts?.length) {
    return { ...previous, source: received.source };
  } else if (received.parts && received.parts.length >= previous.parts.length &&
             previous.parts.every(p => received.parts!.some(q => normalized(q.name) === normalized(p.name)))) {
    return received;
  }
  return { ...received, count: null, included: "unknown", parts: undefined, resolution: "unknown",
    evidence: disagreement([previous.evidence, received.evidence]) };
}

export function optionalPower(quote: string): boolean {
  const sentences = quote.trim().split(/[.!?]+/).filter(Boolean);
  if (sentences.length === 1 && !/\b(?:and|but|however|requires?[^.;]*;|must)\b/i.test(quote) &&
      /\b(?:batteries|cells)\s*(?:\(optional\)|(?:are |for )?(?:optional|backup only)\b)/i.test(quote)) return true;
  return /^(?:optional(?: (?:backup|back-up))?(?: batteries| cells| power)?\s*[:(-]|for (?:optional backup|backup only)\b|use [^.!?]{1,60} for (?:optional backup|backup only)\b)/i.test(quote);
}

export function componentRequirements(row: Requirement): Requirement[] {
  if (row.kind !== "battery" || row.included !== "unknown" || !row.parts?.length ||
      row.parts.reduce((count, part) => count + part.count, 0) !== row.count ||
      new Set(row.parts.map(part => part.included)).size < 2) return [row];
  return row.parts.map(part => ({
    ...row, key: row.key + ":" + part.name.toLowerCase(), count: part.count, included: part.included,
    parts: [part], resolution: part.included === "unknown" || row.source === "unknown" ? "unknown" :
      row.source === "estimate" || !row.evidence ? "estimated" : "confirmed",
  }));
}

/** Only sum independently named components. Ignore duplicate rows. A stated whole-product total must agree. */
export function reconcileBatteries(rows: BatterySpec[]): BatterySpec[] {
  const groups = new Map<string, BatterySpec[]>();
  for (const row of rows) {
    const type = normalizeBatteryType(row.type);
    const group = groups.get(type) ?? [];
    group.push(row);
    groups.set(type, group);
  }
  return [...groups.values()].map(input => {
    // A single unscoped product statement retains its established whole-product meaning.
    const group = input.length === 1 ? input : input.map(row => ({
      ...row, component: row.component || printedComponent(row.evidence),
    }));
    const first = group[0]!;
    const unresolved = { ...first, count: null, included: "unknown" as const, evidence: "" };
    const disputed = { ...unresolved, evidence: disagreement(group.map(row => row.evidence)) };
    // "Each sensor requires two" gives the count for one sensor, not the number of sensors shipped.
    if (group.some(row => /\b(?:each|every) [^.!?]{1,48} (?:requires?|uses?|takes?|needs?)\b|\b(?:batteries|cells) (?:per|for each)\b/i.test(row.evidence))) return unresolved;
    const components = new Map<string, BatterySpec>();
    const totals: BatterySpec[] = [];
    for (const row of group) {
      const key = row.component?.trim().toLowerCase().replace(/^(?:the|an?)\s+/, "");
      if (!key) { totals.push(row); continue; }
      const statement = " " + normalized(row.evidence) + " ";
      const subject = printedComponent(row.evidence);
      if (!statement.includes(" " + normalized(key) + " ") || !printedCount(row) ||
          (subject && normalized(subject) !== normalized(key))) return unresolved;
      const prior = components.get(key);
      if (prior && (row.count !== prior.count || row.included !== "unknown" && prior.included !== "unknown" && row.included !== prior.included)) return disputed;
      if (!prior || prior.included === "unknown") components.set(key, row);
    }
    const parts = [...components.values()];
    const total = totals.find(row => row.included !== "unknown") ?? totals[0];
    if (total && totals.some(row => row.count !== total.count || row.included !== "unknown" && row.included !== total.included)) return disputed;
    if (!parts.length) return total!;
    if (parts.some(row => row.count === null) || new Set(parts.map(row => row.evidence)).size !== parts.length) return unresolved;
    const keys = [...components.keys()];
    if (keys.some(k => keys.some(other => k !== other && (` ${other} `).includes(` ${k} `)))) return unresolved;
    const breakdown = parts.map(row => ({ name: row.component!, count: row.count!, included: row.included }));
    const sum = parts.reduce((n, row) => n + row.count!, 0);
    if (total && (total.count !== sum || parts.some(row => row.included !== "unknown" && total.included !== "unknown" && row.included !== total.included))) return disputed;
    if (total) return { ...total, parts: breakdown, evidence: [total.evidence, ...parts.map(row => row.evidence)].join(" / ").slice(0, 400) };
    if (parts.length < 2) return { ...unresolved, parts: breakdown };
    const source = parts.some(part => part.source === "unknown") ? "unknown" :
      parts.some(part => part.source === "estimate") ? "estimate" : first.source;
    return { ...first, source, parts: breakdown, count: sum, included: parts.every(row => row.included === first.included) ? first.included : "unknown", evidence: parts.map(row => row.evidence).join(" / ").slice(0, 400) };
  });
}
