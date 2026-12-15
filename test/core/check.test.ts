import { describe, expect, it } from "vitest";
import { computeReadiness, emptyState, handleEvent, resolveCheckTarget, type CheckOutcome, type HouseholdState, type InboundEvent } from "../../src/core";

// Fixtures only: an invented product and hand-written sandbox outcomes. Not live Luxor results.
const noInfo = {
  product_name: "Zeta Widget Brian", model_or_identifier_if_visible: null, identified: true, batteries: [], tools: [], other_items: [],
  charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown", estimated_prep_minutes: null, question_for_user: null,
};
const lookupFinding = (batteries: unknown[]) => ({ source: "manufacturer" as const, host: "zeta.example", url: "https://zeta.example/en-US/products/zeta-brain-rot-brian", canonicalName: "Zeta Widget Brain Rot Brian", extraction: { ...noInfo, batteries } });
const prov = { sha256: "a".repeat(64), bytes: 224012, retrievedAt: 1_800_000_000_000, mode: "transfer" as const, sessionId: "01a26db0-test", vmMs: 1708, url: "https://zeta.example/en-US/products/zeta-brain-rot-brian" };
const ok = (findings: Array<{ type: string; count: number; included: "yes" | "no" | "unknown"; quote?: string }>, over: Partial<Extract<CheckOutcome, { ok: true }>> = {}): CheckOutcome => ({
  ok: true, rejected: 0, provenance: prov, findings: findings.map((f) => ({ quote: "Batteries 3 x AA required, included", ...f })), ...over,
});
const step = (s: HouseholdState, e: InboundEvent, check = true) => handleEvent(s, e, { lookup: true, check });
const texts = (r: { replies: { text: string }[] }) => r.replies.map((x) => x.text);

/** One gift (Zeta) with a maker page, with the given battery state from the lookup. */
function withGift(batteries: unknown[] = [{ type: "AA", count: 3, included: "yes", evidence: "Batteries 3 x AA required, included" }]): HouseholdState {
  const a = step(emptyState(), { eventId: "p1", kind: "photo", extraction: noInfo });
  return step(a.state, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: lookupFinding(batteries) }).state;
}
const checkEv = (id = "c1"): InboundEvent => ({ eventId: id, kind: "text", text: "CHECK 1" });

describe("CHECK: resolving what to check", () => {
  it("is honest when it is not open", () => {
    expect(texts(handleEvent(withGift(), checkEv(), { lookup: true }))[0]).toMatch(/isn't available yet/);
  });
  it("nothing to check, unknown gift, ambiguous gift, no maker page", () => {
    expect(resolveCheckTarget(emptyState(), "")).toMatchObject({ kind: "reply", text: expect.stringMatching(/nothing to check/) });
    const s = withGift();
    expect(resolveCheckTarget(s, "9")).toMatchObject({ kind: "reply", text: expect.stringMatching(/couldn't find/) });
    expect(resolveCheckTarget(s, "")).toEqual({ kind: "gift", giftId: "gift-1" });
    expect(resolveCheckTarget(s, "1")).toEqual({ kind: "gift", giftId: "gift-1" });
    expect(resolveCheckTarget(s, "zeta widget")).toEqual({ kind: "gift", giftId: "gift-1" });
    const two = step(s, { eventId: "p2", kind: "photo", extraction: noInfo }).state;
    expect(resolveCheckTarget(two, "")).toMatchObject({ kind: "reply", text: expect.stringMatching(/Which gift\?/) });
    expect(resolveCheckTarget(two, "2")).toMatchObject({ kind: "reply", text: expect.stringMatching(/don't have the maker's page/) }); // gift 2 has no page yet
  });
  it("announces the check with ONE short progress message", () => {
    const r = step(withGift(), checkEv());
    expect(texts(r)).toHaveLength(1);
    expect(texts(r)[0]).toMatch(/Checking gift 1 .* isolated sandbox/);
  });
  it("opted-out chats get nothing", () => {
    const s = step(withGift(), { eventId: "stop", kind: "text", text: "STOP" }).state;
    expect(texts(step(s, checkEv()))).toEqual([]);
    expect(texts(step(s, { eventId: "c:check", kind: "check", giftId: "gift-1", outcome: ok([{ type: "AA", count: 3, included: "yes" }]) }))).toEqual([]);
  });
});

describe("CHECK: applying a sandbox-verified outcome", () => {
  it("confirms an existing requirement without changing the list, and records provenance privately", () => {
    const s = withGift();
    const r = step(s, { eventId: "c1:check", kind: "check", giftId: "gift-1", outcome: ok([{ type: "AA", count: 3, included: "yes" }], { identifiers: { item: "71172", upc: "193052098443" } }) });
    expect(texts(r)).toHaveLength(2);
    expect(texts(r)[0]).toMatch(/Checked in an isolated sandbox: the maker's page for Zeta Widget Brain Rot Brian \(item 71172\) says 3 AA batteries \(included\)/);
    expect(texts(r)[0]).toContain("https://zeta.example/en-US/products/zeta-brain-rot-brian");
    expect(texts(r)[1]).toMatch(/matches your list, so nothing changed/);
    expect(r.state.gifts[0]!.checked).toMatchObject({ result: "confirmed", sessionId: "01a26db0-test", sha256: "a".repeat(64), mode: "transfer", vmMs: 1708 });
    expect(r.state.gifts[0]!.requirements.filter((q) => q.kind === "battery")).toHaveLength(1);
    expect(texts(r).join(" ")).not.toMatch(/unknown/i);
  });
  it("replaces a photo-based guess with the maker's statement: no double counting, owned stock deducted once", () => {
    const s0 = step(emptyState(), { eventId: "p1", kind: "photo", extraction: { ...noInfo, batteries: [{ type: "AA", count: 2, included: "no", evidence: "needs 2 AA" }] } }).state;
    const s1 = step(s0, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: lookupFinding([{ type: "AA", count: 2, included: "no", evidence: "Requires 2 AA batteries (not included)" }]) }).state;
    const s2 = step(s1, { eventId: "h", kind: "text", text: "I have 1 AA" }).state;
    const r = step(s2, { eventId: "c1:check", kind: "check", giftId: "gift-1", outcome: ok([{ type: "AA", count: 4, included: "no", quote: "Requires 4 AA batteries (not included)" }]) });
    const batt = r.state.gifts[0]!.requirements.filter((q) => q.kind === "battery");
    expect(batt).toHaveLength(1);
    expect(batt[0]).toMatchObject({ name: "AA", count: 4, included: "no", source: "manufacturer", resolution: "confirmed" });
    expect(computeReadiness(r.state).shopping.find((l) => l.name === "AA")).toMatchObject({ needed: 4, owned: 1, toBuy: 3 });
    expect(texts(r)[1]).toMatch(/I updated your list \(AA: was 2 not included\)/);
    expect(r.state.gifts[0]!.checked?.result).toBe("updated");
  });
  it("touches only batteries: prep jobs, tools and the user's owned stock stay as they were", () => {
    const s0 = step(emptyState(), { eventId: "p1", kind: "photo", extraction: { ...noInfo, assembly: "yes", prep_evidence: { assemble: "Assembly required" }, tools: [{ name: "Phillips screwdriver", evidence: "Phillips screwdriver required" }] } }).state;
    const s1 = step(s0, { eventId: "p1:lookup", kind: "lookup", giftId: "gift-1", finding: lookupFinding([{ type: "AA", count: 3, included: "yes", evidence: "3 AA included" }]) }).state;
    const before = JSON.stringify(s1.gifts[0]!.requirements.filter((q) => q.kind !== "battery"));
    const r = step(s1, { eventId: "c:check", kind: "check", giftId: "gift-1", outcome: ok([{ type: "AA", count: 3, included: "yes" }]) });
    expect(JSON.stringify(r.state.gifts[0]!.requirements.filter((q) => q.kind !== "battery"))).toBe(before);
  });
  it("a user's own statement outranks the document", () => {
    const s = withGift();
    const g = s.gifts[0]!;
    g.requirements.find((q) => q.kind === "battery")!.source = "user";
    const r = step(s, { eventId: "c:check", kind: "check", giftId: "gift-1", outcome: ok([{ type: "AA", count: 9, included: "no" }]) });
    expect(r.state.gifts[0]!.requirements.find((q) => q.kind === "battery")).toMatchObject({ count: 3, source: "user" });
    expect(texts(r)[0]).toContain("says 9 AA batteries (not included)");
    expect(texts(r)[1]).toContain("I kept your list");
    expect(r.state.gifts[0]!.checked?.result).toBe("conflict");
  });
  it.each(["listing", undefined] as const)("compares a %s page without promoting it to maker evidence", (kind) => {
    const s = withGift();
    const g = s.gifts[0]!;
    if (kind) g.sourcePage!.kind = kind;
    else delete g.sourcePage!.kind;
    const before = structuredClone(g.requirements);
    const r = step(s, { eventId: "retailer:check", kind: "check", giftId: g.id, outcome: ok([{ type: "AA", count: 2, included: "no" }]) });
    expect(texts(r)[0]).toContain(kind ? "retailer listing" : "saved product page");
    expect(texts(r)[0]).toContain("2 AA batteries (not included)");
    expect(texts(r)[1]).toContain("I kept your list");
    expect(r.state.gifts[0]!.requirements).toEqual(before);
  });
  it("different counts for one type on the same page are a conflict, never a guess", () => {
    const r = step(withGift(), { eventId: "c:check", kind: "check", giftId: "gift-1", outcome: ok([{ type: "AA", count: 3, included: "yes" }, { type: "AA", count: 4, included: "yes" }]) });
    expect(texts(r)[0]).toMatch(/different counts for AA/);
    expect(r.state.gifts[0]!.checked?.result).toBe("conflict");
    expect(r.state.gifts[0]!.requirements.find((q) => q.kind === "battery")).toMatchObject({ count: 3 });
  });
  it("no finding leaves the list as it was and says so", () => {
    const r = step(withGift(), { eventId: "c:check", kind: "check", giftId: "gift-1", outcome: ok([]) });
    expect(texts(r)).toEqual([expect.stringMatching(/found no exact battery statement.*left your list as it was/)]);
    expect(r.state.gifts[0]!.checked?.result).toBe("no_finding");
  });
  it("every failure reason is explicit and leaves the list unchanged", () => {
    for (const reason of ["budget", "limit", "unavailable", "timeout", "document", "unreadable"] as const) {
      const s = withGift();
      const r = step(s, { eventId: `c:${reason}`, kind: "check", giftId: "gift-1", outcome: { ok: false, reason } });
      expect(texts(r)).toHaveLength(1);
      expect(JSON.stringify(r.state.gifts)).toBe(JSON.stringify(s.gifts));
    }
  });
  it("a redelivered result event applies once and replays only unsent replies with the same keys", () => {
    const s = withGift();
    const e: InboundEvent = { eventId: "c1:check", kind: "check", giftId: "gift-1", outcome: ok([{ type: "AA", count: 4, included: "no" }]) };
    const a = step(s, e);
    const b = step(a.state, e);
    expect(b.duplicate).toBe(true);
    expect(b.state).toBe(a.state);
    expect(b.replies.map((x) => x.idempotencyKey)).toEqual(a.replies.map((x) => x.idempotencyKey));
  });
  it("a removed gift is ignored", () => {
    const s = step(withGift(), { eventId: "rm", kind: "text", text: "REMOVE 1" }).state;
    expect(texts(step(s, { eventId: "c:check", kind: "check", giftId: "gift-1", outcome: ok([{ type: "AA", count: 3, included: "yes" }]) }))).toEqual([]);
  });
});

describe("HELP advertises CHECK only when it is available to this chat", () => {
  it("off: no CHECK line; on: one plain line with the limit", () => {
    const off = texts(handleEvent(withGift(), { kind: "text", eventId: "h1", text: "HELP" } as never, { lookup: true })).join(" ");
    expect(off).not.toMatch(/CHECK/);
    const on = texts(handleEvent(withGift(), { kind: "text", eventId: "h2", text: "HELP" } as never, { lookup: true, check: true })).join(" ");
    expect(on).toMatch(/Text CHECK \(or CHECK 2\)/);
    expect(on).toMatch(/exact sentence is really on it/);
    expect(on).toMatch(/3 per day/);
  });
});

describe("scoped manufacturer findings through the CHECK command", () => {
  const robot = {type: "AAA", count: 3, included: "no" as const, quote: "Botley requires (3) three AAA batteries."};
  const remote = {type: "AAA", count: 2, included: "no" as const, quote: "The Remote Programmer requires (2) two AAA batteries."};
  const apply = (state: HouseholdState, findings: Array<typeof robot>, id: string) =>
    step(state, {kind: "check", eventId: id, giftId: "gift-1", outcome: ok(findings)});
  it("uses both named parts, preserves their citations, and keeps a later remote-only confirmation scoped", () => {
    const result = apply(withGift(), [robot, remote, remote], "verified-pair");
    const gift = result.state.gifts[0]!;
    expect(gift.checked?.result).toBe("updated");
    expect(gift.requirements.find(r => r.name === "AAA")?.count).toBe(5);
    expect(texts(result).join(" ")).toContain("3 for Botley");
    expect(texts(result).join(" ")).toContain("2 for Remote Programmer");
    const later = apply(result.state, [remote], "same-remote");
    expect(later.state.gifts[0]!.disputedBatterySizes).not.toContain("AAA");
    expect(later.state.gifts[0]!.requirements.find(r => r.name === "AAA")?.count).toBe(5);
  });
  it("keeps same-size but separately included cells outside mandatory shopping totals", () => {
    const result = step(withGift(), {kind: "check", eventId: "mixed-inclusions", giftId: "gift-1",
      outcome: ok([{...robot, included: "yes", quote: "Botley requires three AAA batteries (included)."}, remote])});
    const shop = step(result.state, {kind: "text", eventId: "shop", text: "SHOP"});
    expect(texts(shop).join(" ")).toMatch(/buy 2/i);
    expect(result.state.gifts[0]!.disputedBatterySizes).not.toContain("AAA");
  });
});
