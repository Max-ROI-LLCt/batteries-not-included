import { describe, expect, it } from "vitest";
import { emptyState, handleEvent, type InboundEvent } from "../../src/core";
import { activityFor } from "../../src/chat/activity";
import { isMirrorKind } from "../../src/worker/mirror";

const noInfo = { product_name: "Zeta Widget", model_or_identifier_if_visible: null, identified: true, batteries: [], tools: [], other_items: [], charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown", estimated_prep_minutes: null, question_for_user: null };
const printed = { ...noInfo, batteries: [{ type: "AA", count: 2, included: "no", evidence: "Requires 2 AA batteries" }] };
const run = (s: ReturnType<typeof emptyState>, e: InboundEvent, lookup = false) => { const r = handleEvent(s, e, { lookup }); return { r, kinds: activityFor(s, r.state, e) }; };

describe("public feed activity mapping", () => {
  it("only ever yields allowlisted keys", () => {
    let s = emptyState();
    for (const e of [{ eventId: "1", kind: "text", text: "START" }, { eventId: "2", kind: "photo", extraction: printed }, { eventId: "3", kind: "text", text: "SHOP" }, { eventId: "4", kind: "text", text: "I have 4 AA" }, { eventId: "5", kind: "text", text: "wibble" }] as InboundEvent[]) {
      const { r, kinds } = run(s, e); s = r.state;
      for (const k of kinds) expect(isMirrorKind(k)).toBe(true);
    }
  });
  it("photo with printed requirements -> photo_received + requirement_identified", () => {
    expect(run(emptyState(), { eventId: "p", kind: "photo", extraction: printed }).kinds).toEqual(["photo_received", "requirement_identified"]);
  });
  it("photo needing a lookup reports only the photo; the lookup reports its own outcome", () => {
    const a = run(emptyState(), { eventId: "p", kind: "photo", extraction: noInfo }, true);
    expect(a.kinds).toEqual(["photo_received"]);
    const b = run(a.r.state, { eventId: "p:lookup", kind: "lookup", giftId: "gift-1", finding: null }, true);
    expect(b.kinds).toEqual(["lookup_not_found", "clarification_requested"]);
  });
  it("an unreadable photo is reported as such", () => {
    expect(run(emptyState(), { eventId: "p", kind: "photo", extraction: { nonsense: true } }).kinds).toEqual(["photo_received", "photo_unreadable"]);
  });
  it("STOP, DELETE and MIRROR OFF are never mirrored; MIRROR OFF silences everything after it", () => {
    let s = emptyState();
    expect(run(s, { eventId: "a", kind: "text", text: "STOP" }).kinds).toEqual([]);
    expect(run(s, { eventId: "b", kind: "text", text: "DELETE" }).kinds).toEqual([]);
    const off = run(s, { eventId: "c", kind: "text", text: "MIRROR OFF" });
    expect(off.kinds).toEqual([]);
    s = off.r.state;
    expect(s.mirrorOptOut).toBe(true);
    expect(run(s, { eventId: "d", kind: "photo", extraction: printed }).kinds).toEqual([]);
    expect(run(s, { eventId: "e", kind: "text", text: "LIST" }).kinds).toEqual([]);
  });
  it("the opt-out survives DELETE, and MIRROR ON returns", () => {
    let s = handleEvent(emptyState(), { eventId: "a", kind: "text", text: "MIRROR OFF" }).state;
    s = handleEvent(s, { eventId: "b", kind: "text", text: "DELETE" }).state;
    expect(s.mirrorOptOut).toBe(true);
    s = handleEvent(s, { eventId: "c", kind: "text", text: "MIRROR ON" }).state;
    expect(s.mirrorOptOut).toBe(false);
  });
  it("an opted-out (STOPped) chat is never mirrored", () => {
    const s = handleEvent(emptyState(), { eventId: "a", kind: "text", text: "STOP" }).state;
    expect(activityFor(null, s, { eventId: "b", kind: "text", text: "LIST" })).toEqual([]);
  });
});
