// The real readiness core, run for one web-test turn. Isolated from real chats: no Linq, no storage, no telemetry.
import { emptyState, handleEvent, type HouseholdState, type InboundEvent, type LookupFinding } from "../core";
import type { VisionResult } from "../azure/vision";
import type { LookupOutcome } from "../lookup/lookup";

export interface BrainDeps {
  vision(bytes: Uint8Array, mime: string): Promise<VisionResult>;
  lookup(name: string, identifier: string | null): Promise<LookupOutcome>;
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

  if (input.image) {
    const v = await deps.vision(input.image.bytes, input.image.mime);
    timings.visionMs = v.ms;
    const ev: InboundEvent = { eventId: `web:${id}`, kind: "photo", extraction: v.ok ? v.extraction : null, unavailable: !v.ok && v.kind !== "bad_output" };
    const r = handleEvent(s, ev, opts);
    s = r.state;
    replies.push(...r.replies.map((x) => ({ text: x.text, stage: "reply" as const })));

    const g = s.gifts.find((x) => x.lookup === "pending");
    if (g) {
      let finding: LookupFinding | null = null;
      let outcome: BrainResult["lookup"] = "failed";
      let l = await deps.lookup(g.name, g.identifier);
      if (!l.ok && l.retryable) l = await deps.lookup(g.name, g.identifier);
      timings.lookupMs = l.ms;
      if (l.ok) { finding = l.finding; outcome = finding ? finding.source : "not_found"; }
      const lr = handleEvent(s, { eventId: `web:${id}:lookup`, kind: "lookup", giftId: g.id, finding }, opts);
      s = lr.state;
      replies.push(...lr.replies.map((x) => ({ text: x.text, stage: "lookup" as const })));
      return { replies, state: s, timings, lookup: outcome };
    }
    return { replies, state: s, timings, lookup: "none" };
  }

  const r = handleEvent(s, { eventId: `web:${id}`, kind: "text", text: input.text ?? "" }, opts);
  return { replies: r.replies.map((x) => ({ text: x.text, stage: "reply" as const })), state: r.state, timings, lookup: "none" };
}

export { emptyState };
