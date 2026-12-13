import { describe, expect, it } from "vitest";
import { emptyState, handleEvent, type HouseholdState, type InboundEvent, type LookupFinding } from "../../src/core";

// Fixtures: invented product, hand-written lookup findings. Not real web results.
const noInfo = {
  product_name: "Zeta Widget Brian", model_or_identifier_if_visible: null, identified: true, batteries: [], tools: [], other_items: [],
  charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown", estimated_prep_minutes: null, question_for_user: null,
};
const finding = (over: Partial<LookupFinding> = {}, x: Record<string, unknown> = {}): LookupFinding => ({
  source: "manufacturer", host: "zeta.example", canonicalName: "Zeta Widget Brain Rot Brian",
  extraction: { ...noInfo, batteries: [{ type: "AA", count: 3, included: "yes", evidence: "Batteries 3 x AA required, included" }], ...x },
  ...over,
});
const photo = (id: string): InboundEvent => ({ eventId: id, kind: "photo", extraction: noInfo });
const step = (s: HouseholdState, e: InboundEvent, lookup = true) => handleEvent(s, e, { lookup });
const texts = (r: { replies: { text: string }[] }) => r.replies.map((x) => x.text);

describe("automatic lookup in the core", () => {
  it("with lookup available: ONE short message, no question to the user yet, gift marked pending", () => {
    const r = step(emptyState(), photo("p1"));
    expect(texts(r)).toHaveLength(1);
    expect(texts(r)[0]).toMatch(/checking online/i);
    expect(r.state.pending).toBeNull();
    expect(r.state.gifts[0]!.lookup).toBe("pending");
  });
  it("without lookup available: falls back to two short messages that ask for the back/side", () => {
    const r = step(emptyState(), photo("p1"), false);
    expect(texts(r)).toHaveLength(2);
    expect(r.state.gifts[0]!.lookup).toBeUndefined();
  });

  it("applies a page-verified manufacturer finding: confirmed AA x3 included, name corrected, source tagged, no UNKNOWN", () => {
    const a = step(emptyState(), photo("p1"));
    const b = step(a.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: finding() });
    const g = b.state.gifts[0]!;
    expect(g.name).toBe("Zeta Widget Brain Rot Brian");
    expect(g.lookup).toBe("done");
    const bat = g.requirements.find((r) => r.kind === "battery")!;
    expect(bat).toMatchObject({ name: "AA", count: 3, included: "yes", source: "manufacturer", resolution: "confirmed" });
    const all = texts(b).join("\n");
    expect(all).toMatch(/maker's site \(zeta\.example\)/);
    expect(all).toMatch(/AA batteries: included \(maker's site\)/);
    expect(all).toMatch(/Name corrected to Zeta Widget Brain Rot Brian/);
    expect(all).not.toMatch(/unknown/i);
    expect(b.state.pending).toBeNull(); // nothing left to ask
  });

  it("a retailer listing is labelled as such", () => {
    const a = step(emptyState(), photo("p1"));
    const b = step(a.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: finding({ source: "listing", host: "shop.example", canonicalName: null }) });
    expect(texts(b).join("\n")).toMatch(/retailer listing \(shop\.example\)/);
    expect(b.state.gifts[0]!.requirements.find((r) => r.kind === "battery")!.source).toBe("listing");
  });

  it("an UNVERIFIED web claim is only a qualified estimate: says so, stays unconfirmed, keeps asking", () => {
    const a = step(emptyState(), photo("p1"));
    const b = step(a.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: finding({ source: "estimate", canonicalName: null }, { batteries: [{ type: "AA", count: 3, included: "no", evidence: "3 AA needed" }] }) });
    const bat = b.state.gifts[0]!.requirements.find((r) => r.kind === "battery")!;
    expect(bat.resolution).toBe("estimated");
    expect(bat.source).toBe("estimate");
    expect(texts(b).join("\n")).toMatch(/couldn't confirm it on the page/i);
    expect(b.state.gifts[0]!.name).toBe("Zeta Widget Brian"); // no rename without verification
    expect(b.state.pending).not.toBeNull();
  });

  it("nothing found: one honest message that asks for the back/side and assumes nothing; never invents a battery", () => {
    const a = step(emptyState(), photo("p1"));
    const b = step(a.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: null });
    expect(texts(b)).toHaveLength(1);
    expect(texts(b)[0]).toMatch(/couldn't find battery or setup details online/i);
    expect(texts(b)[0]).toMatch(/haven't assumed anything/i);
    expect(b.state.gifts[0]!.requirements.some((r) => r.kind === "battery")).toBe(false);
    expect(b.state.pending).not.toBeNull();
  });

  it("a finding with no usable content is treated as nothing found", () => {
    const a = step(emptyState(), photo("p1"));
    const b = step(a.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: finding({}, { batteries: [] }) });
    expect(texts(b)[0]).toMatch(/couldn't find battery or setup/i);
  });

  it("is applied once: a duplicate lookup event re-sends only unsent replies and does not change state", () => {
    const a = step(emptyState(), photo("p1"));
    const ev: InboundEvent = { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: finding() };
    const b = step(a.state, ev);
    const c = step(b.state, ev);
    expect(c.duplicate).toBe(true);
    expect(c.state).toEqual(b.state);
    expect(c.replies.map((r) => r.idempotencyKey)).toEqual(b.replies.map((r) => r.idempotencyKey));
  });

  it("is silent if the gift was removed meanwhile, or the user opted out", () => {
    const a = step(emptyState(), photo("p1"));
    const removed = step(a.state, { eventId: "r", kind: "text", text: "REMOVE 1" });
    expect(step(removed.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: finding() }).replies).toEqual([]);
    const stopped = step(a.state, { eventId: "s", kind: "text", text: "STOP" });
    expect(step(stopped.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: finding() }).replies).toEqual([]);
  });

  it("a confirmed lookup never overrides something the box itself printed (photo text outranks a listing)", () => {
    const printed = { ...noInfo, batteries: [{ type: "AA", count: 4, included: "no", evidence: "Requires 4 x AA (not included)" }] };
    const a = step(emptyState(), { eventId: "p1", kind: "photo", extraction: printed });
    expect(a.state.gifts[0]!.lookup).toBeUndefined(); // already confirmed: no lookup promised
    const b = step(a.state, { eventId: "x", kind: "lookup", giftId: "gift-1", finding: finding({ source: "listing" }) });
    expect(b.state.gifts[0]!.requirements.find((r) => r.name === "AA")).toMatchObject({ count: 4, included: "no", source: "photo_text" });
  });

  it("a lookup-confirmed requirement feeds the shopping arithmetic like any other (not included -> buy)", () => {
    const a = step(emptyState(), photo("p1"));
    const b = step(a.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: finding({}, { batteries: [{ type: "AA", count: 3, included: "no", evidence: "3 x AA batteries required, not included" }] }) });
    const shop = step(b.state, { eventId: "s", kind: "text", text: "SHOP" });
    expect(texts(shop).join(" ")).toMatch(/AA batteries: need 3, you have 0, buy 3/);
    const have = step(shop.state, { eventId: "h", kind: "text", text: "I have 2 AA" });
    expect(texts(have).join(" ")).toMatch(/still need to buy 1/);
  });
});
