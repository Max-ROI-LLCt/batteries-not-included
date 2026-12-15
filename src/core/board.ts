// Christmas Eve Board: the read model and the write actions behind the private board page. Pure functions over the same
// HouseholdState the text commands use, so a board tick and a text "DONE" are the same mutation and LIST reflects both.
import { PREP_LABEL } from "./gifts";
import { computeReadiness, computeTonight, inventoryKey } from "./readiness";
import { batteryLabel, normalizeItemName } from "./text";
import type { HouseholdState, PrepJob, RequirementStatus } from "./types";

export interface BoardView {
  gifts: Array<{
    number: number;
    name: string;
    identifier: string | null;
    /** Exact page the researched requirements came from (https only), when there is one. */
    sourcePage: { url: string; host: string } | null;
    question: string | null;
    requirements: Array<{
      key: string;
      kind: "battery" | "supply" | "tool" | "prep";
      label: string;
      count: number | null;
      state: RequirementStatus["state"];
      detail: string;
      /** Where we learned it: user / manufacturer / photo_text / listing / estimate. */
      source: string;
      resolution: string;
      done: boolean;
    }>;
  }>;
  shopping: Array<{ kind: "battery" | "supply"; item: string; label: string; needed: number; owned: number; toBuy: number; estimated: boolean; unresolvedGifts: number[] }>;
  tools: Array<{ name: string; owned: boolean; giftNumbers: number[] }>;
  tonight: { jobs: Array<{ giftNumber: number; giftName: string; job: PrepJob; label: string; done: boolean }>; openCount: number; estimatedMinutes: number };
  inventory: Record<string, number>;
  counts: { ready: number; needsAction: number; unresolved: number };
}

export function boardView(state: HouseholdState): BoardView {
  const r = computeReadiness(state);
  const t = computeTonight(state);
  const gifts = [...state.gifts].sort((a, b) => a.number - b.number);
  return {
    gifts: gifts.map((g) => ({
      number: g.number,
      name: g.name,
      identifier: g.identifier,
      sourcePage: g.sourcePage ? { url: g.sourcePage.url, host: g.sourcePage.host } : null,
      question: g.question,
      requirements: g.requirements
        .filter((q) => !(q.kind === "prep" && q.included === "unknown" && q.source === "unknown")) // never seen anywhere: not shown as a task
        .map((q) => {
          const st = r.statuses.find((s) => s.giftNumber === g.number && s.key === q.key);
          return {
            key: q.key,
            kind: q.kind,
            label: q.kind === "battery" ? batteryLabel(q.name) : q.kind === "prep" ? PREP_LABEL[q.name as PrepJob] : q.name,
            count: q.count,
            state: st?.state ?? "unresolved",
            detail: st?.detail ?? "",
            source: q.source,
            resolution: q.resolution,
            done: q.done,
          };
        }),
    })),
    shopping: r.shopping.map((l) => ({
      kind: l.kind, item: l.name, label: l.kind === "battery" ? batteryLabel(l.name) : l.name,
      needed: l.needed, owned: l.owned, toBuy: l.toBuy, estimated: l.estimated, unresolvedGifts: l.unresolvedGifts,
    })),
    tools: r.tools,
    tonight: {
      jobs: gifts.flatMap((g) =>
        g.requirements
          .filter((q) => q.kind === "prep" && q.included === "yes")
          .map((q) => ({ giftNumber: g.number, giftName: g.name, job: q.name as PrepJob, label: PREP_LABEL[q.name as PrepJob], done: q.done })),
      ),
      openCount: t.jobs.length,
      estimatedMinutes: t.estimatedMinutes,
    },
    inventory: { ...state.inventory },
    counts: r.counts,
  };
}

export type BoardAction =
  | { type: "prep"; giftNumber: number; job: PrepJob; done: boolean }
  | { type: "owned"; item: string; qty: number }
  | { type: "tool"; name: string; owned: boolean };

export type BoardActionResult = { ok: true } | { ok: false; error: "invalid" | "not_found" | "opted_out" };

const JOBS: readonly string[] = ["charge", "setup", "assemble"];

/** Validate untrusted JSON into a BoardAction (or null). Every field is checked; nothing is passed through. */
export function parseBoardAction(raw: unknown): BoardAction | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (o["type"] === "prep") {
    const n = o["giftNumber"];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 1_000_000) return null;
    if (typeof o["job"] !== "string" || !JOBS.includes(o["job"])) return null;
    if (typeof o["done"] !== "boolean") return null;
    return { type: "prep", giftNumber: n, job: o["job"] as PrepJob, done: o["done"] };
  }
  if (o["type"] === "owned") {
    const q = o["qty"];
    if (typeof o["item"] !== "string" || o["item"].length < 1 || o["item"].length > 60) return null;
    if (typeof q !== "number" || !Number.isInteger(q) || q < 0 || q > 10_000) return null;
    return { type: "owned", item: o["item"], qty: q };
  }
  if (o["type"] === "tool") {
    if (typeof o["name"] !== "string" || o["name"].length < 1 || o["name"].length > 60 || typeof o["owned"] !== "boolean") return null;
    return { type: "tool", name: o["name"], owned: o["owned"] };
  }
  return null;
}

/** Idempotent "set" semantics: replaying the same action never changes the outcome twice. Mutates `s` only on success. */
export function applyBoardAction(s: HouseholdState, a: BoardAction): BoardActionResult {
  if (s.optedOut) return { ok: false, error: "opted_out" };
  if (a.type === "prep") {
    const g = s.gifts.find((x) => x.number === a.giftNumber);
    const q = g?.requirements.find((r) => r.kind === "prep" && r.name === a.job && r.included === "yes");
    if (!g || !q) return { ok: false, error: "not_found" };
    if (q.done !== a.done) g.revision = (g.revision ?? 0) + 1;
    q.done = a.done;
    return { ok: true };
  }
  if (a.type === "owned") {
    const key = inventoryKey(s, a.item);
    if (a.qty === 0) delete s.inventory[key];
    else s.inventory[key] = a.qty;
    return { ok: true };
  }
  const name = normalizeItemName(a.name);
  const known = s.gifts.some((g) => g.requirements.some((r) => r.kind === "tool" && r.name === name));
  if (!known) return { ok: false, error: "not_found" };
  const has = s.ownedTools.includes(name);
  if (a.owned && !has) s.ownedTools.push(name);
  if (!a.owned && has) s.ownedTools = s.ownedTools.filter((t) => t !== name);
  return { ok: true };
}
