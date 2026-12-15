import { PRODUCT_CATEGORIES, type ProductCategory } from "./types";
import { normalizeBatteryType, normalizeItemName, sanitizeText } from "./text";
import type {
  BatterySpec,
  Extraction,
  OtherItemSpec,
  PrepJob,
  Source,
  ToolSpec,
  Tri,
} from "./types";

export type ParseResult = { ok: true; value: Extraction } | { ok: false; error: string };

const MAX_ITEMS = 12;
const MAX_COUNT = 1000;
const MAX_MINUTES = 600;
/** Evidence that actually talks about power. */
const BATTERY_WORDS = /batter|\bcells?\b|\bAA{1,2}\b|\bAAA\b|\b[CD]\s*cell|\b9\s*v\b|button cell|coin cell|\bCR\d{3,4}\b|\bLR\d{2,3}\b|power source|powered by/i;
const SOURCES: readonly Source[] = ["photo_text", "manufacturer", "listing", "user", "estimate", "unknown"];

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function tri(v: unknown, field: string): Tri {
  if (v === "yes" || v === "no" || v === "unknown") return v;
  throw new Error(`${field} must be yes|no|unknown`);
}

function count(v: unknown, field: string): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_COUNT) return v;
  throw new Error(`${field} must be an integer 0..${MAX_COUNT} or null`);
}

function source(v: unknown): Source | undefined {
  if (v === undefined) return undefined;
  if (typeof v === "string" && (SOURCES as readonly string[]).includes(v)) return v as Source;
  throw new Error("invalid source");
}

function list(v: unknown, field: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`${field} must be an array`);
  if (v.length > MAX_ITEMS) throw new Error(`${field} has more than ${MAX_ITEMS} entries`);
  return v;
}

function nameOf(v: unknown, field: string, norm: (s: string) => string): string {
  const s = sanitizeText(v, 60);
  if (!s || !norm(s)) throw new Error(`${field} needs a name`);
  return s;
}

/**
 * Validate untrusted recognition output. Fail closed: any structural problem rejects
 * the whole extraction (the engine then asks for a clearer photo) rather than guessing.
 * All free text is sanitised and length-capped; none of it is ever treated as instructions.
 */
export function parseExtraction(raw: unknown): ParseResult {
  try {
    if (!isObj(raw)) throw new Error("extraction must be an object");
    const identified = raw["identified"];
    if (typeof identified !== "boolean") throw new Error("identified must be boolean");

    const productName = raw["product_name"] == null ? null : sanitizeText(raw["product_name"], 80) || null;
    const identifier =
      raw["model_or_identifier_if_visible"] == null
        ? null
        : sanitizeText(raw["model_or_identifier_if_visible"], 40) || null;
    if (identified && !productName) throw new Error("identified gift needs product_name");

    const batteries: BatterySpec[] = list(raw["batteries"], "batteries").flatMap((b, i): BatterySpec[] => {
      if (!isObj(b)) throw new Error(`batteries[${i}] must be an object`);
      const rawType = sanitizeText(b["type"], 60);
      if (!rawType) throw new Error(`batteries[${i}].type needs a name`);
      const type = normalizeBatteryType(rawType);
      const src = source(b["source"]);
      const evidence = sanitizeText(b["evidence"], 160);
      // Never let a battery requirement exist without battery-related printed evidence when even the size is unknown:
      // an "unknown battery" inferred from unrelated box text (a feature list, say) is an invention, not a finding.
      // A non-size entry ("rechargeable battery", "built-in") is not a replaceable-battery requirement at all.
      if (type === "") return [];
      if (type === "UNKNOWN" && !BATTERY_WORDS.test(evidence)) return [];
      return [{
        type: rawType,
        component: sanitizeText(b["component"], 60) || null,
        inclusionEvidence: sanitizeText(b["inclusion_evidence"], 160),
        count: count(b["count"], `batteries[${i}].count`),
        included: tri(b["included"], `batteries[${i}].included`),
        evidence,
        ...(src ? { source: src } : {}),
      }];
    });

    const tools: ToolSpec[] = list(raw["tools"], "tools").map((t, i) => {
      if (!isObj(t)) throw new Error(`tools[${i}] must be an object`);
      const src = source(t["source"]);
      return {
        name: nameOf(t["name"], `tools[${i}].name`, normalizeItemName),
        evidence: sanitizeText(t["evidence"], 160),
        ...(src ? { source: src } : {}),
      };
    });

    const otherItems: OtherItemSpec[] = list(raw["other_items"], "other_items").map((o, i) => {
      if (!isObj(o)) throw new Error(`other_items[${i}] must be an object`);
      const src = source(o["source"]);
      return {
        name: nameOf(o["name"], `other_items[${i}].name`, normalizeItemName),
        count: count(o["count"], `other_items[${i}].count`),
        included: tri(o["included"], `other_items[${i}].included`),
        evidence: sanitizeText(o["evidence"], 160),
        ...(src ? { source: src } : {}),
      };
    });

    let minutes: number | null = null;
    const m = raw["estimated_prep_minutes"];
    if (m !== null && m !== undefined) {
      if (typeof m !== "number" || !Number.isFinite(m) || m < 0 || m > MAX_MINUTES) {
        throw new Error(`estimated_prep_minutes must be 0..${MAX_MINUTES} or null`);
      }
      minutes = Math.round(m) > 0 ? Math.round(m) : null; // "0 minutes" is never evidence of anything: no estimate
    }

    const out: Extraction = {
      product_name: productName,
      ...(PRODUCT_CATEGORIES.includes(raw.product_category as ProductCategory) ? { product_category: raw.product_category as ProductCategory } : {}),
      model_or_identifier_if_visible: identifier,
      identified,
      batteries,
      tools,
      other_items: otherItems,
      charge_needed: tri(raw["charge_needed"], "charge_needed"),
      account_or_app_setup: tri(raw["account_or_app_setup"], "account_or_app_setup"),
      assembly: tri(raw["assembly"], "assembly"),
      estimated_prep_minutes: minutes,
      question_for_user: sanitizeText(raw["question_for_user"], 200) || null,
    };

    const pe = raw["prep_evidence"];
    if (pe !== undefined) {
      if (!isObj(pe)) throw new Error("prep_evidence must be an object");
      const evidence: Partial<Record<PrepJob, string>> = {};
      for (const job of ["charge", "setup", "assemble"] as const) {
        const s = sanitizeText(pe[job], 160);
        if (s) evidence[job] = s;
      }
      out.prep_evidence = evidence;
    }
    return { ok: true, value: out };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "invalid extraction" };
  }
}
