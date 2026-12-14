// The real readiness core, run for one web-test turn. Isolated from real chats: no Linq, no storage, no telemetry.
import { conversationIntent } from "../core/conversation";
import { researchIssue, researchGift, type Search } from "../lookup/research";
import { emptyState, parseCommand, type Gift, type ConversationIntent, handleEvent, type HouseholdState, type InboundEvent } from "../core";
import type { VisionResult } from "../azure/vision";

export interface BrainDeps {
  vision(bytes: Uint8Array, mime: string): Promise<VisionResult>;
  lookup: Search | import("../lookup/staged").StagedResearch;
  discover?: import("../lookup/catalog").Discover;
  budget?(): Promise<boolean>;
  intent?(text: string, gifts: Gift[]): Promise<ConversationIntent | undefined>;
  /** Unique id source so one turn never collides with another. */
  id(): string;
}

export interface BrainReply { text: string; stage: "reply" | "lookup" }
export interface BrainResult { replies: BrainReply[]; state: HouseholdState; timings: { visionMs: number | null; lookupMs: number | null }; lookup: "none" | "manufacturer" | "listing" | "estimate" | "not_found" | "failed" }

export async function runBrainTurn(
  state: HouseholdState,
  input: { text?: string; image?: { bytes: Uint8Array; mime: string } },
  deps: BrainDeps,
): Promise<BrainResult> {
  const timings = { visionMs: null as number | null, lookupMs: null as number | null };
  const opts = { lookup: true };
  const id = deps.id();
  let s = state;
  const replies: BrainReply[] = [];

  let ev: InboundEvent;
  if (input.image) {
    const v = await deps.vision(input.image.bytes, input.image.mime);
    timings.visionMs = v.ms;
    ev = { eventId: `web:${id}`, kind: "photo", extraction: v.ok ? v.extraction : null, unavailable: !v.ok && v.kind !== "bad_output" };
  } else {
    const text = input.text ?? "";
    let intent: ConversationIntent | undefined;
    if (deps.intent && !s.optedOut && parseCommand(text).type === "unknown" && !conversationIntent(s, text) && (!deps.budget || await deps.budget())) intent = await deps.intent(text, s.gifts);
    ev = { eventId: `web:${id}`, kind: "text", text, intent };
  }
  const r = handleEvent(s, ev, opts);
  s = r.state;
  replies.push(...r.replies.map(x => ({ text: x.text, stage: "reply" as const })));
  const g = s.gifts.find(x => x.lookup === "pending" && x.lookupEvent === ev.eventId);
  if (!g) return { replies, state: s, timings, lookup: "none" };
  const result = await researchGift(g.proposedIdentity?.name ?? g.name, g.proposedIdentity ? g.proposedIdentity.model : g.identifier, deps.lookup, deps.budget ?? (async () => true), Date.now, g.createdByEvent !== ev.eventId, g.proposedIdentity ? undefined : g.listingUrl, g.proposedIdentity ? undefined : g.category, deps.discover, g.proposedIdentity ? [] : g.missedHosts, g.proposedIdentity ? undefined : g);
  timings.lookupMs = result.ms;
  const finding = result.ok && result.finding?.source !== "estimate" ? result.finding : null;
  const lr = handleEvent(s, { eventId: `web:${id}:lookup`, kind: "lookup", giftId: g.id, finding, choices: result.choices, issue:researchIssue(result), publisherPage:result.identity && {name:result.identity.name,url:result.identity.url}, missedHosts:result.missedHosts, failure: result.ok ? undefined : result.why === "budget" ? "budget" : "unavailable" }, opts);
  replies.push(...lr.replies.map(x => ({ text: x.text, stage: "lookup" as const })));
  return { replies, state: lr.state, timings, lookup: result.ok ? finding?.source ?? "not_found" : "failed" };
}
export { emptyState };
