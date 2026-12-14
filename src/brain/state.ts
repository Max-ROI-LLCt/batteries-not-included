// The public web test keeps NO server-side state. A multi-turn demo carries its household state in the browser and
// posts it back each time, so that state is untrusted input: rebuild a fresh, bounded object from known fields only.
import { PRODUCT_CATEGORIES } from "../core/types";
import { absenceLabels, confirmsAbsence, type Absence } from "../core/absence";
import { publisherLink } from "../core/publisher-link";
import { retailerListing } from "../core/listing";
import { safePageUrl } from "../core/text";
import { reconcileStoredHousehold } from "../core/gifts";
import type { Gift, HouseholdState, Requirement } from "../core";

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
  const row: Requirement = { key, kind, name, count, included, source, evidence, resolution, done: v["done"] };
  const page = safePageUrl(v.sourceUrl);
  if (page) row.sourceUrl = page.url;
  if (Array.isArray(v.parts) && v.parts.length <= 12 && kind === "battery") {
    const parts = v.parts.flatMap(p => isObj(p) && str(p.name, 60) && int(p.count, 100) !== null ? [{ name: String(p.name), count: Number(p.count) }] : []);
    if (parts.length && parts.length === v.parts.length && parts.reduce((n, p) => n + p.count, 0) === count) row.parts = parts;
  }
  return row;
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
  g.category = oneOf(v.category, PRODUCT_CATEGORIES) ?? undefined;
  if (Array.isArray(v.missedHosts)) g.missedHosts = v.missedHosts.filter((h): h is string=>typeof h==="string" && h.length<100 && /^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/.test(h)).slice(-4);
  if (Array.isArray(v.sourceNotes)) g.sourceNotes = v.sourceNotes.slice(0,4).flatMap(n => {
    const url = isObj(n) && safePageUrl(n.url);
    return url && typeof n.text === "string" && n.text.length <= 360 ? [{text:n.text,url:url.url}] : [];
  });
  if (isObj(v.verifiedAbsences)) for (const category of Object.keys(absenceLabels) as Absence[]) {
    const row = v.verifiedAbsences[category];
    if (!isObj(row) || typeof row.quote !== "string" || !confirmsAbsence(category, row.quote, row.quote)) continue;
    const page = safePageUrl(row.url);
    if (page) (g.verifiedAbsences ??= {})[category] = { quote: row.quote, url: page.url };
  }
  if (typeof v.listingUrl === "string") g.listingUrl = (retailerListing(v.listingUrl) ?? publisherLink(v.listingUrl))?.url;
  if (isObj(v.sourcePage)) {
    const page = safePageUrl(v.sourcePage.url);
    const kind = oneOf(v.sourcePage.kind, ["manufacturer", "listing"] as const);
    if (page && kind) g.sourcePage = { ...page, kind, document: v.sourcePage.document === true, ...(typeof v.sourcePage.sha256 === "string" && /^[0-9a-f]{64}$/.test(v.sourcePage.sha256) ? {sha256:v.sourcePage.sha256} : {}) };
  }
  if(isObj(v.publisherPage) && str(v.publisherPage.name,200) && safePageUrl(v.publisherPage.url)) g.publisherPage={name:String(v.publisherPage.name),url:String(v.publisherPage.url)};
  g.researchIssue = oneOf(v.researchIssue,["budget","service","facts","edition","sources"] as const) ?? undefined;
  if (v["noPackaging"] === true) g.noPackaging = true;
  if (Array.isArray(v.optionalAccessories)) g.optionalAccessories = v.optionalAccessories.filter((x): x is string => typeof x === "string" && x.length <= 60).slice(0, 6);
  if (v["lookup"] === "done") g.lookup = "done"; // a client can never smuggle in a pending lookup
  return g;
}

export const MAX_STATE_BYTES = 40_000;

/** Returns a clean state, or null if the input is not a valid web-test state. `null`/absent input = a fresh household. */
export function cleanClientState(raw: unknown, empty: () => HouseholdState): HouseholdState | null {
  if (raw === undefined || raw === null) { const f = empty(); f.mirrorOptOut = true; return f; }
  if (!isObj(raw) || raw["version"] !== 1 || !Array.isArray(raw["gifts"]) || raw["gifts"].length > 12) return null;
  const s = empty();
  s.lastPhotoIssue = oneOf(raw.lastPhotoIssue, ["download","format","size","budget","reader","unreadable"] as const) ?? undefined;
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
  if (typeof raw.focusGiftId === "string" && s.gifts.some(g => g.id === raw.focusGiftId)) s.focusGiftId = raw.focusGiftId;
  const p = raw["pending"];
  if (isObj(p)) {
    const giftId = str(p["giftId"], 40), question = str(p["question"], 300);
    if (giftId && question !== null && s.gifts.some((g) => g.id === giftId)) s.pending = { giftId, question };
  }
  s.mirrorOptOut = true; // the web test never touches the public feed
  return reconcileStoredHousehold(s);
}

/** What goes back to the browser: the household without the delivery bookkeeping. */
export function publicClientState(s: HouseholdState): HouseholdState {
  return { ...structuredClone(s), events: [], optedOut: false };
}
