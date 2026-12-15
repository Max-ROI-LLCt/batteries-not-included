// Gift-readiness core types. Pure data: no Linq, no Cloudflare, no network.
// Everything here is JSON-serialisable so a Durable Object can persist it as-is.

export type Tri = "yes" | "no" | "unknown";

/** Where a requirement came from. `user` and `manufacturer` outrank `photo_text`. */
export type Source = "photo_text" | "manufacturer" | "listing" | "user" | "estimate" | "unknown";

/** confirmed = exact claim backed by non-estimate evidence; estimated = a qualified guess; unknown = not known. */
export type Resolution = "confirmed" | "estimated" | "unknown";

export type RequirementKind = "battery" | "supply" | "tool" | "prep";
export type PrepJob = "charge" | "setup" | "assemble";

// ---- Recognition output (what a vision model / fixture hands to the core) ----

export interface BatteryPart { name: string; count: number; included: Tri }
export interface BatterySpec {
  component?: string | null;
  parts?: BatteryPart[];
  type: string;
  count: number | null;
  included: Tri;
  evidence: string;
  source?: Source;
}
export interface ToolSpec {
  name: string;
  evidence: string;
  source?: Source;
}
export interface OtherItemSpec {
  name: string;
  count: number | null;
  included: Tri;
  evidence: string;
  source?: Source;
}

/** Mirrors the structured extraction fields in CLAUDE.md. Text inside is untrusted data. */
export interface Extraction {
  product_name: string | null;
  model_or_identifier_if_visible: string | null;
  identified: boolean;
  batteries: BatterySpec[];
  tools: ToolSpec[];
  other_items: OtherItemSpec[];
  charge_needed: Tri;
  account_or_app_setup: Tri;
  assembly: Tri;
  estimated_prep_minutes: number | null;
  question_for_user: string | null;
  /** Optional printed evidence for the three prep flags. Absent evidence => source "estimate". */
  prep_evidence?: Partial<Record<PrepJob, string>>;
}

// ---- Household state ----

export interface Requirement {
  parts?: BatteryPart[];
  /** Stable identity within a gift: `${kind}:${normalised name}`. Used for merge/replace. */
  key: string;
  kind: RequirementKind;
  /** Normalised display name: battery type ("AA"), supply/tool name, or prep job. */
  name: string;
  /** Consumables only. null = unknown count (unknown is NOT zero). */
  count: number | null;
  /** Consumables: is it supplied in the box? Prep jobs: yes = needed, unknown = unresolved. */
  included: Tri;
  source: Source;
  /** Private evidence. Never published; sanitised and length-capped. */
  evidence: string;
  resolution: Resolution;
  /** Prep jobs only. */
  done: boolean;
}

export interface Gift {
  optionalPowerNotes?: string[];
  revision?: number;
  disputedBatterySizes?: string[];
  installation?: import("./installation").Installation;
  namedAfterPhoto?: boolean;
  id: string;
  /** User-facing, monotonically increasing, never reused (REMOVE 2). */
  number: number;
  name: string;
  identifier: string | null;
  identified: boolean;
  requirements: Requirement[];
  estimatedPrepMinutes: number | null;
  question: string | null;
  createdByEvent: string;
  /** Online lookup state: "pending" = a lookup was promised and has not been applied yet. Absent = never looked up. */
  lookup?: "pending" | "done";
  /** Where researched requirements came from: exact page URL, host and market (from the URL locale, e.g. "US"). */
  sourcePage?: { url: string; host: string; region: string | null; kind?: "manufacturer" | "listing" };
  /** Private record of the last sandbox CHECK of this gift against its maker page (never published). */
  checked?: { at: number; result: "confirmed" | "updated" | "no_finding" | "conflict"; sha256: string; sessionId: string; mode: "direct" | "transfer"; bytes: number; vmMs: number; url: string };
}

export interface Outbound {
  giftContext?: import("./gift-context").GiftContext;
  /** Deterministic: derived from the inbound event and reply index. Safe to resend. */
  idempotencyKey: string;
  text: string;
  /**
   * Set ONLY on the single STOP acknowledgement. Linq rejects every send to an opted-out recipient
   * (error 2024), including this courtesy message, unless that one request sets `override_optout`.
   * The sender must apply it to this request only, once, and never inside a retry loop.
   */
  overrideOptout?: boolean;
}

export interface EventRecord {
  eventId: string;
  outbound: Outbound[];
  sentKeys: string[];
}

export type PhotoIssue = "budget" | "format" | "size" | "download" | "reader" | "unreadable";

export interface HouseholdState {
  lastPhotoIssue?: PhotoIssue;
  version: 1;
  nextGiftNumber: number;
  gifts: Gift[];
  /** Owned consumables by normalised name (e.g. "AA": 12). */
  inventory: Record<string, number>;
  ownedTools: string[];
  pending: { giftId: string; question: string } | null;
  optedOut: boolean;
  /** true = the user excluded their activity from the public activity feed (MIRROR OFF). Survives DELETE. */
  mirrorOptOut?: boolean;
  /** Bounded FIFO of processed events (dedup + reply guard). Array, not a map: ids are external input. */
  events: EventRecord[];
}

// ---- Events in / replies out ----

/** Result of an automatic online lookup for one gift. The worker verified the page; the core only applies it. */
export interface LookupFinding {
  /** Untrusted until validated: same shape as Extraction (the lookup's own `question_for_user` is ignored). */
  extraction: unknown;
  /**
   * manufacturer / listing: the quoted excerpt was found on the fetched page.
   * estimate: a web claim we could NOT verify on the page: treated as a qualified guess.
   */
  source: "manufacturer" | "listing" | "estimate";
  /** Display host of the cited page (no path, no query). */
  host: string;
  /** Page-verified product name, only for an exact product match. */
  canonicalName: string | null;
  /** Exact https URL of the page whose text was checked (manufacturer/listing only). Validated again by the core. */
  url?: string | null;
}

/**
 * Result of one CHECK: the maker's document parsed inside an isolated sandbox and confirmed by the Worker. The worker produces it;
 * the core only applies it. Quotes are private evidence (stored on the requirement, never published).
 */
export type CheckOutcome =
  | {
      ok: true;
      findings: Array<{ type: string; count: number; included: Tri; quote: string }>;
      /** Parser findings the Worker could not confirm in its own copy of the document (dropped). */
      rejected: number;
      identifiers?: { item?: string; upc?: string };
      provenance: { sha256: string; bytes: number; retrievedAt: number; mode: "direct" | "transfer"; sessionId: string; vmMs: number; url: string };
    }
  | { ok: false; reason: "budget" | "limit" | "unavailable" | "timeout" | "document" | "unreadable" };

export type InboundEvent =
  | {kind:"shopping_help";eventId:string;message:string;stock?:{size:string;add:number}}
  | {kind:"delegated_reply"; eventId:string;message:string}
  | { eventId: string; kind: "text"; text: string }
  /** Applies the result of a sandbox CHECK for a gift. */
  | { eventId: string; kind: "check"; giftId: string; outcome: CheckOutcome }
  /** Applies (or records the absence of) an online lookup for a gift. `finding: null` = nothing reliable found. */
  | { eventId: string; kind: "lookup"; giftId: string; finding: LookupFinding | null }
  /** `extraction` is untrusted and is validated by the core before use. */
  | {
      eventId: string;
      kind: "photo";
      extraction: unknown;
      context?: import("./gift-context").GiftContext;
      /** The photo could not be read because our reader was unavailable (outage, timeout, budget), not because it was unclear. */
      unavailable?: boolean;
      issue?: PhotoIssue;
    };

export interface HandleResult {
  state: HouseholdState;
  /** Replies still to be sent. For a duplicate event: only those not yet confirmed sent. */
  replies: Outbound[];
  duplicate: boolean;
}

// ---- Derived views ----

export type ReadyState = "ready" | "needs_action" | "unresolved";

export interface RequirementStatus {
  giftNumber: number;
  giftName: string;
  key: string;
  label: string;
  state: ReadyState;
  detail: string;
  /** Consumables: units covered from owned inventory (allocated once, in gift order). */
  coveredByOwned: number;
  /** Consumables: units still to buy. */
  shortfall: number;
}

export interface ShoppingLine {
  kind: "battery" | "supply";
  name: string;
  /** Sum of known counts for items NOT included in the box. */
  needed: number;
  /** True if any part of `needed` is a qualified guess rather than confirmed. */
  estimated: boolean;
  owned: number;
  toBuy: number;
  /** Gifts whose count or inclusion is unknown; `needed` is then a lower bound. */
  unresolvedGifts: number[];
}

export interface ToolLine {
  name: string;
  giftNumbers: number[];
  owned: boolean;
}

export interface Readiness {
  statuses: RequirementStatus[];
  shopping: ShoppingLine[];
  tools: ToolLine[];
  counts: { ready: number; needsAction: number; unresolved: number };
}

export interface TonightJob {
  giftNumber: number;
  giftName: string;
  job: PrepJob;
  label: string;
}

export interface Tonight {
  jobs: TonightJob[];
  /** Sum of per-gift estimates for gifts that still have open jobs. Always an estimate. */
  estimatedMinutes: number;
  giftsWithoutEstimate: number;
}
