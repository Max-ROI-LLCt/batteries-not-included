// A quote can be genuine and still describe another size, a component, or box contents.
import { normalizeBatteryType } from "./text";
import type { BatterySpec, Tri } from "./types";

const numbers = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const normalized = (s: string) => s.toLowerCase().normalize("NFKC").replace(/[×✕]/g, "x").replace(/[“”"']/g, "").replace(/[-‐‑]/g, " ");

export function supportedBattery(b: BatterySpec): BatterySpec {
  const type = normalizeBatteryType(b.type);
  const size = /^[A-Z0-9]{1,12}$/.test(type) ? type.toLowerCase() : "";
  const q = normalized(b.evidence);
  const n = b.count;
  const amount = n === 1 ? "(?:1|one|a single)" : n !== null && n > 0 ? `(?:${n}|${numbers[n] ?? n})` : null;
  const separator = String.raw`\s*(?:\(\d+\)\s*)?(?:x\s*)?(?:new\s+)?(?:pre\s?installed\s+)?(?:size\s+)?(?:1[.,]5\s*v\s*)?(?:alkaline\s+|lithium\s+)?`;
  const perUnit = /\bbatter(?:ies|y)\s+(?:for each|per) [a-z]+\b|\beach [a-z]+ (?:requires?|uses?|takes?)\b/.test(q);
  const quantity = (!perUnit || !!b.component) && amount && size && new RegExp(`\\b${amount}${separator}${size}\\b|\\b${size}\\s*(?:batter(?:y|ies)|cells?)?\\s*(?:x|:|\\()\\s*${amount}\\b`, "i").test(q);
  const sizePrinted = !!size && new RegExp(`\\b${size}\\b`).test(q);
  const inc = normalized(b.inclusionEvidence || b.evidence)
    .replace(/\b(batter(?:y|ies)|cells?) (?:are |is )?required and (?=(?:not )?(?:included|supplied)\b)/g,"$1 ")
    .replace(/\baa(?:\s*\(lr6\)|\/lr6\b)|\baaa(?:\s*\(lr03\)|\/lr03\b)/g, alias=>alias.match(/^a+/)![0])
    .replace(/(batter(?:y|ies))\.\s*\(not included\)/g, "$1 not included");
  const namesPower = /\bbatter(?:y|ies)\b|\bcells?\b/.test(inc) || (!!size && new RegExp(`\\b${size}\\b`).test(inc));
  const incPhrase = inc.split(/[.;!?]\s+/).filter(part => /\bbatter(?:y|ies)\b|\bcells?\b/.test(part) || (!!size && new RegExp(`\\b${size}\\b`).test(part)));
  const applicable = incPhrase.filter(part => {
    const sizes = part.match(/\b(?:aaaa|aaa|aa|c|d|9v|cr\d{4}|lr\d{2})\b/g);
    return !sizes || sizes.every(printed => printed === size);
  });
  const demoOnly = /\b(?:demo(?:nstration)?|try[ -]me)\b/.test(inc);
  const positive = applicable.some(part => /\bpre\s?installed (?:alkaline )?(?:aaaa|aaa|aa|9v|cr\d{4}) (?:alkaline )?batter(?:y|ies)\b/.test(part) || /(?:batter(?:y|ies)|cells?|required|\baa{1,3})[\s():,–-]*(?:(?:are|is)\s+)?(?:included|pre\s?installed|supplied)\b|\b(?:includes?|comes? with)\s+(?:(?:a|an|\d+|one|two|three|four)\s+)?(?:aa{1,3}|batter(?:y|ies)|cells?)/.test(part));
  const negative = applicable.some(part => /(?:batter(?:y|ies)|cells?|required|\baa{1,3})[\s():,–-]*(?:(?:are|is)\s+)?(?:not (?:included|supplied|provided)|sold separately|purchased separately)\b/.test(part) || /\bno batteries (?:are )?included/.test(part));
  // A single installed cell is also a printed quantity ("with CR2032 coin cell battery installed").
  const installedOne = !!size && applicable.some(part => new RegExp(
    `\\bwith (?:an? |one )?${size} (?:coin cell |button cell |lithium )?battery (?:already |pre )?installed\\b`
  ).test(part)) && !negative;
  const included: Tri = !namesPower ? "unknown" : b.included === "no" && negative ? "no" : b.included === "yes" && (positive || installedOne) && !negative && !demoOnly ? "yes" : "unknown";
  return { ...b, type: sizePrinted ? b.type : "unknown", count: quantity || (n === 1 && installedOne) ? n : null, included };
}

/** Only sum independently named components. Ignore duplicate rows. A stated whole-product total must agree. */
export function reconcileBatteries(rows: BatterySpec[], componentPowerSection = false): BatterySpec[] {
  const groups = new Map<string, BatterySpec[]>();
  for (const row of rows) {
    const type = normalizeBatteryType(row.type);
    const group = groups.get(type) ?? [];
    group.push(row);
    groups.set(type, group);
  }
  return [...groups.values()].map(group => {
    const first = group[0]!;
    const unresolved = { ...first, count: null, included: "unknown" as const, evidence: "" };
    const components = new Map<string, BatterySpec>();
    const totals: BatterySpec[] = [];
    for (const row of group) {
      const key = row.component?.trim().toLowerCase().replace(/^(?:the|an?)\s+/, "");
      if (!key) { totals.push(row); continue; }
      if (!normalized(row.evidence).includes(normalized(key))) return unresolved;
      const prior = components.get(key);
      if (prior && (row.count !== prior.count || row.included !== "unknown" && prior.included !== "unknown" && row.included !== prior.included)) return unresolved;
      if (!prior || prior.included === "unknown") components.set(key, row);
    }
    const parts = [...components.values()];
    const total = totals.find(row => row.included !== "unknown") ?? totals[0];
    if (total && totals.some(row => row.count !== total.count || row.included !== "unknown" && row.included !== total.included)) return unresolved;
    if (!parts.length) return total!;
    if (parts.some(row => row.count === null) || new Set(parts.map(row => row.evidence)).size !== parts.length) return unresolved;
    const keys = [...components.keys()];
    if (keys.some(k => keys.some(other => k !== other && (` ${other} `).includes(` ${k} `)))) return unresolved;
    const breakdown = parts.map(row => ({ name: row.component!, count: row.count!, ...(componentPowerSection ? {included:row.included} : {}) }));
    const sum = parts.reduce((n, row) => n + row.count!, 0);
    if (total && (total.count !== sum || parts.some(row => row.included !== "unknown" && total.included !== "unknown" && row.included !== total.included))) return unresolved;
    if (total) return { ...total, parts: breakdown, evidence: [total.evidence, ...parts.map(row => row.evidence)].join(" / ").slice(0, 400) };
    if (parts.length < 2 && !componentPowerSection) return unresolved;
    return { ...first, parts: breakdown, count: sum, included: parts.every(row => row.included === first.included) ? first.included : "unknown", evidence: parts.map(row => row.evidence).join(" / ").slice(0, 400) };
  });
}
