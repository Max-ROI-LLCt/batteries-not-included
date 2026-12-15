import { checkPageUrl } from "../lookup/page";
import { safePageUrl } from "../core/text";
import { normalizeSavedGift } from "../core/gifts";
// The public web test keeps NO server-side state. A multi-turn demo carries its household state in the browser and
// posts it back each time, so that state is untrusted input: rebuild a fresh, bounded object from known fields only.
import type { BatteryPart, Gift, HouseholdState, Requirement } from "../core";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.length <= max ? v : null);
const int = (v: unknown, max: number): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max ? v : null);
const oneOf = <T extends string>(v: unknown, set: readonly T[]): T | null => (typeof v === "string" && (set as readonly string[]).includes(v) ? (v as T) : null);

const TRI = ["yes", "no", "unknown"] as const;
const SOURCES = ["photo_text", "manufacturer", "listing", "user", "estimate", "unknown"] as const;
const RES = ["confirmed", "estimated", "unknown"] as const;
const KINDS = ["battery", "supply", "tool", "prep"] as const;

function requirement(v: unknown): Requirement | null {
  if (!isObj(v)) return null;
  const key = str(v["key"], 120), name = str(v["name"], 100), evidence = str(v["evidence"], 400);
  const kind = oneOf(v["kind"], KINDS), included = oneOf(v["included"], TRI), source = oneOf(v["source"], SOURCES), resolution = oneOf(v["resolution"], RES);
  const count = v["count"] === null ? null : int(v["count"], 100000);
  if (!key || !name || evidence === null || !kind || !included || !source || !resolution || (v["count"] !== null && count === null) || typeof v["done"] !== "boolean") return null;
  let parts: BatteryPart[] | undefined;
  if (v.parts !== undefined) {
    if (kind !== "battery" || !Array.isArray(v.parts) || v.parts.length > 12) return null;
    parts = [];
    for (const part of v.parts) {
      if (!isObj(part)) return null;
      const label = str(part.name, 60), quantity = int(part.count, 1000), supplied = oneOf(part.included, TRI);
      if (!label || quantity === null || !supplied || parts.some(p => p.name.toLowerCase() === label.toLowerCase())) return null;
      parts.push({ name: label, count: quantity, included: supplied });
    }
    if (count !== null && parts.reduce((n,p) => n+p.count, 0) !== count) return null;
  }
  return { key, kind, name, count, included, source, evidence, resolution, done: v["done"], ...(parts ? {parts} : {}) };
}

function publicEvidenceUrl(url: string): boolean {
  const parsed = checkPageUrl(url, {});
  if (!parsed) return false;
  return ![...parsed.searchParams.keys()].some(k => /(?:token|signature|credential|x-amz-|x-goog-|^sig$|^key$)/i.test(k));
}

function gift(v: unknown): Gift | null {
  if (!isObj(v)) return null;
  const id = str(v["id"], 40), name = str(v["name"], 120), number = int(v["number"], 100000);
  if (!id || !name || number === null || typeof v["identified"] !== "boolean" || !Array.isArray(v["requirements"]) || v["requirements"].length > 30) return null;
  const requirements = v["requirements"].map(requirement);
  if (requirements.some((r) => r === null)) return null;
  const identifier = v["identifier"] === null ? null : str(v["identifier"], 60);
  const question = v["question"] === null ? null : str(v["question"], 300);
  const minutes = v["estimatedPrepMinutes"] === null ? null : int(v["estimatedPrepMinutes"], 600);
  if ((v["identifier"] !== null && identifier === null) || (v["question"] !== null && question === null) || (v["estimatedPrepMinutes"] !== null && minutes === null)) return null;
  const g: Gift = { id, number, name, identifier, identified: v["identified"], requirements: requirements as Requirement[], estimatedPrepMinutes: minutes, question, createdByEvent: "web" };
  if (isObj(v.sourcePage)) {
    const page = safePageUrl(v.sourcePage.url);
    const kind = oneOf(v.sourcePage.kind, ["manufacturer", "listing"] as const);
    // This browser-only state can display a public page. Its fields never authorize a fetch or sandbox run.
    if (page && publicEvidenceUrl(page.url)) g.sourcePage = { ...page, ...(kind ? { kind } : {}) };
  }
  if (v["lookup"] === "done") g.lookup = "done"; // a client can never smuggle in a pending lookup
  if (v.revision !== undefined) {
    const revision = int(v.revision, Number.MAX_SAFE_INTEGER);
    if (revision === null) return null;
    g.revision = revision;
  }
  if (v.namedAfterPhoto === true) g.namedAfterPhoto = true;
  if (v.optionalPowerNotes !== undefined) {
    if (!Array.isArray(v.optionalPowerNotes) || v.optionalPowerNotes.length > 12 ||
        v.optionalPowerNotes.some(note => !str(note,160))) return null;
    g.optionalPowerNotes = v.optionalPowerNotes as string[];
  }
  if (v.disputedBatterySizes !== undefined) {
    if (!Array.isArray(v.disputedBatterySizes) || v.disputedBatterySizes.length > 12 ||
        v.disputedBatterySizes.some(size => typeof size !== "string" || !/^[A-Z0-9]{1,12}$/.test(size))) return null;
    g.disputedBatterySizes = [...new Set(v.disputedBatterySizes as string[])];
  } else if (isObj(v.checked) && v.checked.result === "conflict") {
    // Older browser states stored only the gift-wide CHECK verdict.
    g.disputedBatterySizes = [...new Set(g.requirements.filter(r => r.kind === "battery").map(r => r.name))];
  }
  if (v.installation !== undefined) {
    if (!isObj(v.installation) || !isObj(v.installation.cells) || Object.keys(v.installation.cells).length > 12) return null;
    const method = oneOf(v.installation.source, ["drawer","separate"] as const);
    if (!method) return null;
    const cells:Record<string,number> = {};
    for (const [size,q] of Object.entries(v.installation.cells)) {
      const quantity = int(q,10000);
      if (!/^[A-Z0-9]{1,12}$/.test(size) || quantity === null) return null;
      cells[size]=quantity;
    }
    g.installation={source:method,cells};
  }
  return normalizeSavedGift(g);
}

export const MAX_STATE_BYTES = 40_000;

/** Returns a clean state, or null if the input is not a valid web-test state. `null`/absent input = a fresh household. */
export function cleanClientState(raw: unknown, empty: () => HouseholdState): HouseholdState | null {
  if (raw === undefined || raw === null) { const f = empty(); f.mirrorOptOut = true; return f; }
  if (!isObj(raw) || raw["version"] !== 1 || !Array.isArray(raw["gifts"]) || raw["gifts"].length > 12) return null;
  const s = empty();
  s.lastPhotoIssue = oneOf(raw.lastPhotoIssue, ["budget","format","size","download","reader","unreadable"] as const) ?? undefined;
  const gifts = raw["gifts"].map(gift);
  if (gifts.some((g) => g === null)) return null;
  s.gifts = gifts as Gift[];
  const next = int(raw["nextGiftNumber"], 100000);
  if (next === null) return null;
  s.nextGiftNumber = Math.max(next, ...s.gifts.map((g) => g.number + 1), 1);
  if (isObj(raw["inventory"])) {
    const entries = Object.entries(raw["inventory"]);
    if (entries.length > 30) return null;
    for (const [k, n] of entries) {
      const q = int(n, 100000);
      if (q === null || k.length > 60 || k === "__proto__") return null;
      if (q > 0) s.inventory[k] = q;
    }
  }
  if (Array.isArray(raw["ownedTools"])) {
    if (raw["ownedTools"].length > 30) return null;
    const tools = raw["ownedTools"].map((t) => str(t, 60));
    if (tools.some((t) => !t)) return null;
    s.ownedTools = tools as string[];
  }
  const p = raw["pending"];
  if (isObj(p)) {
    const giftId = str(p["giftId"], 40), question = str(p["question"], 300);
    if (giftId && question !== null && s.gifts.some((g) => g.id === giftId)) s.pending = { giftId, question };
  }
  s.mirrorOptOut = true; // the web test never touches the public feed
  return s;
}

/** What goes back to the browser: the household without the delivery bookkeeping. */
export function publicClientState(s: HouseholdState): HouseholdState {
  return { ...structuredClone(s), events: [], optedOut: false };
}
