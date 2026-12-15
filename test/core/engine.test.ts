import { describe, expect, it } from "vitest";
import {
  computeReadiness,
  emptyState,
  handleEvent,
  markSent,
  parseExtraction,
  MAX_EVENTS,
  type HouseholdState,
  type InboundEvent,
} from "../../src/core";
import * as fx from "../fixtures/extractions";

let n = 0;
const photo = (extraction: unknown, eventId = `evt-${++n}`): InboundEvent => ({ eventId, kind: "photo", extraction });
const text = (t: string, eventId = `evt-${++n}`): InboundEvent => ({ eventId, kind: "text", text: t });

/** Apply events in order, returning final state and each event's reply text. */
function run(events: InboundEvent[], start: HouseholdState = emptyState()) {
  let state = start;
  const replies: string[][] = [];
  for (const e of events) {
    const r = handleEvent(state, e);
    state = r.state;
    replies.push(r.replies.map((o) => o.text));
  }
  return { state, replies };
}
const allText = (r: string[][]) => r.flat().join("\n");

describe("a shopping note to forward", () => {
  it("allocates stock against confirmed needs before estimates and leaves out gift titles, evidence and links", () => {
    const { state } = run([photo(fx.mysteryRobot), photo(fx.roboPup), photo(fx.roboPup), text("I have 5 AA")]);
    const note = allText(run([text("What should I pick up? ")], state).replies);
    expect(note).toContain("Pick up 3 × AA batteries");
    expect(note).toContain("Find or borrow: phillips screwdriver");
    expect(note).toContain("Check the box before buying: AA batteries");
    expect(note).not.toMatch(/Robo-Pup|Mystery Robot|RP-200|https?:|Requires 4/);
  });
  it("distinguishes missing information from included or owned supplies", () => {
    const { state } = run([photo(fx.glowGlobe), photo(fx.turboCar)]);
    const note = allText(run([text("share my shopping list")], state).replies);
    expect(note).toMatch(/Nothing confirmed to buy/);
    expect(note).toContain("Check the box before buying: AAA batteries");
    expect(note).not.toContain("Pick up ");
    const covered = allText(run([photo(fx.roboPup), text("I have 4 AA"), text("STORE LIST")]).replies.slice(-1));
    expect(covered).toMatch(/Nothing confirmed to buy/);
    expect(covered).not.toMatch(/Pick up|details are still open/);
  });
  it("gives a public invitation only when asked and respects STOP", () => {
    const { state } = run([photo(fx.roboPup)]);
    const note = allText(run([text("invite a friend")], state).replies);
    expect(note).toContain("https://batteries.kinganlogic.com/");
    expect(note).not.toMatch(/Robo-Pup|\/b\/|RP-200/);
    expect(run([text("STOP"), text("INVITE"), text("STORE LIST")], state).replies.slice(1)).toEqual([[], []]);
  });
});

describe("one labeled sample added", () => {
  it("adds a gift with evidence-backed requirements and replies in 2-4 short plain-text messages", () => {
    const { state, replies } = run([photo(fx.roboPup)]);
    expect(state.gifts).toHaveLength(1);
    const g = state.gifts[0]!;
    expect(g.number).toBe(1);
    expect(g.name).toBe("Robo-Pup Walker");
    const aa = g.requirements.find((r) => r.key === "battery:AA")!;
    expect(aa).toMatchObject({ count: 4, included: "no", source: "photo_text", resolution: "confirmed" });
    expect(aa.evidence).toContain("4 x AA");
    expect(g.requirements.find((r) => r.key === "tool:phillips screwdriver")).toBeTruthy();
    expect(replies[0]!.length).toBeGreaterThanOrEqual(2);
    expect(replies[0]!.length).toBeLessThanOrEqual(4);
    expect(replies[0]!.join("\n")).toMatch(/Needs 4 AA batteries/);
    expect(replies[0]!.join("\n")).not.toMatch(/[*_#`]/); // plain text only
    expect(replies[0]!.join("\n")).toMatch(/about 5 min \(estimate\)/);
  });
});

describe("LIST / SHOP / TONIGHT", () => {
  it("LIST summarises every gift with ready / to do / unresolved counts and no percentage", () => {
    const { replies } = run([photo(fx.roboPup), photo(fx.glowGlobe), text("LIST")]);
    const list = replies[2]!.join("\n");
    expect(list).toMatch(/2 gifts: 0 ready, 2 still to sort out\./);
    expect(list).toMatch(/1\. Robo-Pup Walker/);
    expect(list).toMatch(/2\. Glow Globe/);
    expect(list).not.toMatch(/%/);
  });

  it("empty LIST/SHOP/TONIGHT are honest, not fabricated", () => {
    const { replies } = run([text("list"), text("shop"), text("tonight")]);
    expect(replies.flat().join(" ")).toMatch(/No gifts yet/);
    expect(replies.flat().join(" ")).toMatch(/Nothing to shop for yet/);
    expect(replies.flat().join(" ")).toMatch(/Nothing planned yet/);
  });

  it("TONIGHT lists open prep jobs with a clearly estimated total", () => {
    const { replies } = run([photo(fx.kidTablet), photo(fx.turboCar), text("tonight")]);
    const t = replies[2]!.join("\n");
    expect(t).toMatch(/Gift 1 Kid Tablet T7: charge it/);
    expect(t).toMatch(/Gift 1 Kid Tablet T7: set up app\/account/);
    expect(t).toMatch(/Gift 2 Turbo Racer RC Car: assemble it/);
    expect(t).toMatch(/Estimated time: about 45 min/);
  });
});

describe("duplicate event + duplicate reply guard", () => {
  it("a redelivered event never mutates state twice and returns identical idempotency keys", () => {
    const e = photo(fx.roboPup, "evt-dup");
    const first = handleEvent(emptyState(), e);
    const again = handleEvent(first.state, e);
    expect(again.duplicate).toBe(true);
    expect(again.state).toBe(first.state); // same object: nothing touched
    expect(again.state.gifts).toHaveLength(1);
    expect(again.state.nextGiftNumber).toBe(2);
    expect(again.replies).toEqual(first.replies);
    expect(first.replies.map((r) => r.idempotencyKey)).toEqual(
      first.replies.map((_, i) => `bni:evt-dup:${i + 1}`),
    );
  });

  it("after a partial send failure only the unsent replies are retried, with the same keys, and the gift is not re-applied", () => {
    const e = photo(fx.roboPup, "evt-partial");
    const first = handleEvent(emptyState(), e);
    expect(first.replies.length).toBeGreaterThanOrEqual(2);
    // message 1 sent, message 2 failed ambiguously
    const afterSend1 = markSent(first.state, "evt-partial", first.replies[0]!.idempotencyKey);
    const retry = handleEvent(afterSend1, e);
    expect(retry.duplicate).toBe(true);
    expect(retry.replies.map((r) => r.idempotencyKey)).toEqual(first.replies.slice(1).map((r) => r.idempotencyKey));
    expect(retry.state.gifts).toHaveLength(1);
    // everything sent -> nothing more to send
    let s = afterSend1;
    for (const r of first.replies.slice(1)) s = markSent(s, "evt-partial", r.idempotencyKey);
    expect(handleEvent(s, e).replies).toEqual([]);
  });

  it("markSent ignores unknown events/keys and is idempotent", () => {
    const first = handleEvent(emptyState(), text("list", "evt-m"));
    const k = first.replies[0]!.idempotencyKey;
    const once = markSent(first.state, "evt-m", k);
    const twice = markSent(once, "evt-m", k);
    expect(twice.events[0]!.sentKeys).toEqual([k]);
    expect(markSent(first.state, "nope", k).events[0]!.sentKeys).toEqual([]);
    expect(markSent(first.state, "evt-m", "bogus").events[0]!.sentKeys).toEqual([]);
  });

  it("an out-of-range eventId is a programming error, not silently accepted", () => {
    expect(() => handleEvent(emptyState(), text("hi", ""))).toThrow(TypeError);
    expect(() => handleEvent(emptyState(), text("hi", "x".repeat(257)))).toThrow(TypeError);
  });

  it("the dedup window is bounded", () => {
    let s = emptyState();
    for (let i = 0; i < MAX_EVENTS + 25; i++) s = handleEvent(s, text("list", `b-${i}`)).state;
    expect(s.events).toHaveLength(MAX_EVENTS);
    expect(s.events[0]!.eventId).toBe("b-25");
  });

  it("event ids that look like object prototype keys are safe", () => {
    const { state } = run([text("list", "__proto__"), text("list", "constructor")]);
    expect(state.events.map((e) => e.eventId)).toEqual(["__proto__", "constructor"]);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });
});

describe("follow-up photo merging and clarification state", () => {
  it("asks about an unknown count, then a follow-up photo corrects the SAME gift without double-counting", () => {
    const first = run([photo(fx.turboCar)]);
    expect(first.state.pending?.giftId).toBe("gift-1");
    expect(first.replies[0]!.join("\n")).toMatch(/How many AA does it need\?/);
    let aa = first.state.gifts[0]!.requirements.find((r) => r.key === "battery:AA")!;
    expect(aa.count).toBeNull();
    expect(aa.resolution).toBe("unknown");

    const second = run([photo(fx.turboCarBatteryCloseup)], first.state);
    expect(second.state.gifts).toHaveLength(1); // corrected, not added
    const reqs = second.state.gifts[0]!.requirements.filter((r) => r.kind === "battery");
    expect(reqs).toHaveLength(1); // replaced, not summed
    aa = reqs[0]!;
    expect(aa).toMatchObject({ count: 4, resolution: "confirmed", source: "photo_text" });
    expect(second.state.pending).toBeNull();
    expect(second.replies[0]!.join("\n")).toMatch(/Updated gift 1/);
    // Arithmetic after the correction: exactly 4, not 4+unknown or 8.
    expect(computeReadiness(second.state).shopping[0]).toMatchObject({ name: "AA", needed: 4, toBuy: 4, unresolvedGifts: [] });
  });

  it("a weaker follow-up never erases stronger recorded data and preserves DONE flags", () => {
    let { state } = run([photo(fx.kidTablet), text("done charge")]);
    expect(state.gifts[0]!.requirements.find((r) => r.key === "prep:charge")!.done).toBe(true);
    const weaker = { ...fx.kidTablet, charge_needed: "unknown" as const, prep_evidence: {} };
    state = run([photo(weaker)], state).state;
    const charge = state.gifts[0]!.requirements.find((r) => r.key === "prep:charge")!;
    expect(charge).toMatchObject({ included: "yes", source: "photo_text", done: true });
  });

  it("a confirmed printed type supersedes an earlier guess instead of counting both", () => {
    const guess = run([photo(fx.mysteryRobot)]);
    const g1 = guess.state.gifts[0]!.requirements[0]!;
    expect(g1).toMatchObject({ resolution: "estimated", source: "estimate" });
    const printed = { ...fx.mysteryRobot, batteries: [{ type: "AAA", count: 2, included: "no" as const, evidence: "2 x AAA" }] };
    const { state } = run([photo(printed)], guess.state);
    const batts = state.gifts[0]!.requirements.filter((r) => r.kind === "battery");
    expect(batts.map((b) => `${b.name}x${b.count}`)).toEqual(["AAAx2"]);
  });

  it("an unidentified photo creates a placeholder; the next photo identifies it rather than adding another gift", () => {
    const first = run([photo(fx.blurry)]);
    expect(first.state.gifts[0]).toMatchObject({ name: "Unidentified gift", identified: false });
    expect(first.replies[0]!.join("\n")).toMatch(/Is this the front of the box/);
    const second = run([photo(fx.roboPup)], first.state);
    expect(second.state.gifts).toHaveLength(1);
    expect(second.state.gifts[0]).toMatchObject({ name: "Robo-Pup Walker", identified: true });
  });

  it("a clearly different product while a question is pending becomes a new gift", () => {
    const first = run([photo(fx.turboCar)]);
    const second = run([photo(fx.kidTablet)], first.state);
    expect(second.state.gifts.map((g) => g.name)).toEqual(["Turbo Racer RC Car", "Kid Tablet T7"]);
  });

  it("removing the gift we asked about clears the pending question", () => {
    const { state } = run([photo(fx.turboCar), text("remove 1")]);
    expect(state.gifts).toHaveLength(0);
    expect(state.pending).toBeNull();
  });

  it("an unrecognised text reminds the user of the open question", () => {
    const { replies } = run([photo(fx.turboCar), text("hmm what")]);
    expect(replies[1]!.join(" ")).toMatch(/Still open: How many AA/);
  });

  it("derives its own question when the model supplies none for unknown inclusion", () => {
    const { replies } = run([photo(fx.glowGlobe)]);
    expect(replies[0]!.join("\n")).toMatch(/Does the box say if the AAA batteries are included\?/);
  });
});

describe("duplicate delivery vs intentional multiple identical gifts", () => {
  it("two different events with the same product are two gifts, flagged, and need 2x the batteries", () => {
    const { state, replies } = run([photo(fx.roboPup), photo(fx.roboPup)]);
    expect(state.gifts.map((g) => g.number)).toEqual([1, 2]);
    expect(replies[1]!.join("\n")).toMatch(/Same product as gift 1; I've counted it separately\. Text REMOVE 2/);
    expect(computeReadiness(state).shopping[0]).toMatchObject({ needed: 8, toBuy: 8 });
  });

  it("the user can undo an accidental twin, and gift numbers are never reused", () => {
    const { state } = run([photo(fx.roboPup), photo(fx.roboPup), text("remove 2"), photo(fx.kidTablet)]);
    expect(state.gifts.map((g) => g.number)).toEqual([1, 3]);
  });
});

describe("arithmetic: needs, owned inventory, unknowns", () => {
  it("never deducts one owned consumable twice across gifts", () => {
    const twin = { ...fx.roboPup, product_name: "Robo-Cat Walker", model_or_identifier_if_visible: "RC-200" };
    const { state } = run([photo(fx.roboPup), photo(twin), text("I have 6 AA")]);
    const r = computeReadiness(state);
    expect(r.shopping).toHaveLength(1);
    expect(r.shopping[0]).toMatchObject({ needed: 8, owned: 6, toBuy: 2 });
    const [a, b] = r.statuses.filter((s) => s.key === "battery:AA");
    expect([a!.coveredByOwned, b!.coveredByOwned]).toEqual([4, 2]); // 6 allocated once: 4 then 2
    expect(a!.state).toBe("ready");
    expect(b!.state).toBe("needs_action");
    expect(a!.coveredByOwned + b!.coveredByOwned).toBe(6);
  });

  it("inventory commands set, add and zero correctly", () => {
    const { state, replies } = run([
      photo(fx.roboPup),
      text("I have 2 AA batteries"),
      text("I got 3 more AA"),
      text("I have 12 AA"),
      text("I have no AA"),
    ]);
    expect(replies[1]!.join(" ")).toMatch(/you have 2 AA\. Your gifts need 4, so you still need to buy 2/);
    expect(replies[2]!.join(" ")).toMatch(/you have 5 AA/);
    expect(replies[3]!.join(" ")).toMatch(/you have 12 AA\. That covers the 4/);
    expect(replies[4]!.join(" ")).toMatch(/you have 0 AA\. Your gifts need 4, so you still need to buy 4/);
    expect(state.inventory).toEqual({});
  });

  it("inventory for something no gift needs is recorded and says so", () => {
    const { state, replies } = run([text("I have 9 AAA")]);
    expect(state.inventory).toEqual({ AAA: 9 });
    expect(replies[0]!.join(" ")).toMatch(/None of your current gifts needs that/);
  });

  it("unknown is not zero: unknown counts/inclusion make a lower bound and stay unresolved", () => {
    const { state, replies } = run([photo(fx.roboPup), photo(fx.turboCar), photo(fx.glowGlobe), text("SHOP")]);
    const r = computeReadiness(state);
    const aa = r.shopping.find((l) => l.name === "AA")!;
    expect(aa).toMatchObject({ needed: 4, toBuy: 4, unresolvedGifts: [2] }); // gift 2 count unknown
    const aaa = r.shopping.find((l) => l.name === "AAA")!;
    expect(aaa).toMatchObject({ needed: 0, toBuy: 0, unresolvedGifts: [3] }); // gift 3 inclusion unknown
    const shop = replies[3]!.join("\n");
    expect(shop).toMatch(/AA batteries: need 4, you have 0, buy 4 \(at least; gift 2 still unknown\)/);
    expect(shop).toMatch(/AAA batteries: quantity not known yet for gift 3/);
    expect(shop).toMatch(/still unresolved/);
  });

  it("included batteries are ready and never added to the shopping list", () => {
    const included = { ...fx.roboPup, batteries: [{ type: "AA", count: 4, included: "yes" as const, evidence: "Batteries included" }], tools: [] };
    const { state } = run([photo(included)]);
    const r = computeReadiness(state);
    expect(r.shopping).toEqual([]);
    expect(r.counts).toEqual({ ready: 1, needsAction: 0, unresolved: 0 });
  });

  it("a guessed requirement is qualified, never reported as confirmed, and cannot be 'ready' from stock alone", () => {
    const { state, replies } = run([photo(fx.mysteryRobot), text("I have 10 AA")]);
    expect(replies[0]!.join("\n")).toMatch(/Needs 3 AA batteries — not included \(estimate, unconfirmed\)/);
    const s = computeReadiness(state).statuses[0]!;
    expect(s.state).toBe("unresolved");
    expect(s.detail).toMatch(/not confirmed/);
  });

  it("tools are reusable: one line per tool regardless of how many gifts need it", () => {
    const twin = { ...fx.roboPup, product_name: "Robo-Cat Walker", model_or_identifier_if_visible: "RC-200" };
    const { state, replies } = run([photo(fx.roboPup), photo(twin), text("shop")]);
    const t = computeReadiness(state).tools;
    expect(t).toEqual([{ name: "phillips screwdriver", giftNumbers: [1, 2], owned: false }]);
    expect(replies[2]!.join("\n")).toMatch(/Tools: phillips screwdriver \(gifts 1, 2\)/);
    const have = run([text("I have a Phillips screwdriver")], state).state;
    expect(computeReadiness(have).tools[0]!.owned).toBe(true);
  });

  it("other consumables (e.g. memory cards) are tracked like batteries", () => {
    const { state } = run([photo(fx.kidTablet), text("I have 1 microSD card")]);
    const r = computeReadiness(state);
    expect(r.shopping).toEqual([
      { kind: "supply", name: "microsd card", needed: 1, estimated: false, owned: 1, toBuy: 0, unresolvedGifts: [] },
    ]); // 1 needed, 1 owned -> nothing to buy
    expect(r.statuses.find((s) => s.key === "supply:microsd card")).toMatchObject({ state: "ready", coveredByOwned: 1 });
  });
});

describe("DONE and REMOVE", () => {
  it("DONE marks a specific job and TONIGHT reflects it", () => {
    const { state, replies } = run([photo(fx.kidTablet), text("DONE charging the tablet"), text("tonight")]);
    expect(replies[1]!.join(" ")).toMatch(/Done: gift 1 Kid Tablet T7, charge\./);
    expect(replies[2]!.join("\n")).not.toMatch(/charge it/);
    expect(replies[2]!.join("\n")).toMatch(/set up app\/account/);
    expect(computeReadiness(state).statuses.find((s) => s.key === "prep:charge")!.state).toBe("ready");
  });

  it("DONE is idempotent-ish: repeating says already done and changes nothing", () => {
    const { replies } = run([photo(fx.kidTablet), text("done charge"), text("done charge")]);
    expect(replies[2]!.join(" ")).toMatch(/already marked done/);
  });

  it("ambiguous DONE asks a question instead of guessing", () => {
    const { state, replies } = run([photo(fx.kidTablet), photo({ ...fx.kidTablet, product_name: "Kid Camera C2", model_or_identifier_if_visible: "C2" }), text("done charge")]);
    expect(replies[2]!.join(" ")).toMatch(/Which one\?.*Gift 1 Kid Tablet T7: charge.*Gift 2 Kid Camera C2: charge/);
    expect(state.gifts.flatMap((g) => g.requirements).filter((r) => r.done)).toHaveLength(0);
    const resolved = run([text("done 2 charge")], state);
    expect(resolved.state.gifts[1]!.requirements.find((r) => r.key === "prep:charge")!.done).toBe(true);
    expect(resolved.state.gifts[0]!.requirements.find((r) => r.key === "prep:charge")!.done).toBe(false);
  });

  it("DONE with an unknown item says so; DONE on a tool marks it owned", () => {
    const { state, replies } = run([photo(fx.roboPup), text("done flux capacitor"), text("done screwdriver")]);
    expect(replies[1]!.join(" ")).toMatch(/couldn't find an open job/);
    expect(state.ownedTools).toEqual(["phillips screwdriver"]);
  });

  it("REMOVE by number or name; ambiguous names ask; unknown says so; inventory is untouched", () => {
    const twin = { ...fx.roboPup }; // same name on purpose
    const { state, replies } = run([photo(fx.roboPup), photo(twin), photo(fx.kidTablet), text("I have 3 AA"), text("remove robo"), text("remove tablet"), text("remove 99")]);
    expect(replies[4]!.join(" ")).toMatch(/Which gift\? 1\. Robo-Pup Walker; 2\. Robo-Pup Walker/);
    expect(replies[5]!.join(" ")).toMatch(/Removed gift 3: Kid Tablet T7/);
    expect(replies[6]!.join(" ")).toMatch(/couldn't find that gift/);
    expect(state.gifts.map((g) => g.number)).toEqual([1, 2]);
    expect(state.inventory).toEqual({ AA: 3 });
  });

  it("a removed gift's needs leave the shopping math (no double counting after correction)", () => {
    const { state } = run([photo(fx.roboPup), photo(fx.kidTablet), text("remove 1")]);
    const r = computeReadiness(state);
    expect(r.shopping.find((l) => l.name === "AA")).toBeUndefined();
  });
});

describe("STOP / START / DELETE", () => {
  it("STOP cancels pending work, suppresses later replies and ignores photos; START resumes", () => {
    const { state, replies } = run([photo(fx.turboCar), text("STOP"), text("list"), photo(fx.roboPup), text("START"), text("list")]);
    expect(state.pending).toBeNull(); // STOP cancelled the open question; START does not resurrect it
    expect(replies[1]!.join(" ")).toMatch(/unsubscribed/);
    expect(replies[2]).toEqual([]);
    expect(replies[3]).toEqual([]);
    expect(replies[4]!.join(" ")).toMatch(/Batteries Not Included/);
    expect(replies[5]!.join(" ")).toMatch(/1 gift:/); // the ignored photo was NOT added
  });

  it("STOP clears the pending clarification", () => {
    const { state } = run([photo(fx.turboCar), text("stop")]);
    expect(state.pending).toBeNull();
    expect(state.optedOut).toBe(true);
  });

  it("STOP is acknowledged every time (compliant confirmation) but nothing else is", () => {
    const { replies } = run([text("stop"), text("stop"), text("anything")]);
    expect(replies[0]).toHaveLength(1);
    expect(replies[1]).toHaveLength(1);
    expect(replies[2]).toEqual([]);
  });

  it("only the STOP acknowledgement asks the sender to override Linq's opt-out block, and the marker survives retries", () => {
    const stop = handleEvent(emptyState(), text("STOP", "evt-stop"));
    expect(stop.replies).toHaveLength(1);
    expect(stop.replies[0]!.overrideOptout).toBe(true);
    expect(handleEvent(stop.state, text("STOP", "evt-stop")).replies[0]!.overrideOptout).toBe(true);
    for (const t of ["hello", "list", "delete", "I have 2 AA"]) {
      for (const r of handleEvent(emptyState(), text(t, `evt-${t}`)).replies) expect(r.overrideOptout).toBeUndefined();
    }
  });

  it("STOP is matched exactly: a longer sentence containing it, or a product named STOP, does not opt the user out", () => {
    const { state } = run([text("please don't stop the music"), photo({ ...fx.roboPup, product_name: "STOP" })]);
    expect(state.optedOut).toBe(false);
    expect(state.gifts[0]!.name).toBe("STOP");
  });

  it("START sends 3 short messages covering purpose, commands and privacy, without over-promising", () => {
    const { replies } = run([text("start")]);
    expect(replies[0]).toHaveLength(3);
    const all = replies[0]!.join("\n");
    expect(all).toMatch(/adults/i);
    expect(all).toMatch(/DELETE/);
    expect(all).toMatch(/STOP/);
    expect(all).toMatch(/provider may keep messages/);
    expect(all).not.toMatch(/zero.retention|no retention|never stored/i);
  });

  it("DELETE erases gifts, inventory, tools and pending work, scrubs old reply text, but keeps dedup markers", () => {
    const e = photo(fx.roboPup, "evt-gift");
    let { state } = run([e, text("I have 3 AA"), text("I have a screwdriver"), photo(fx.turboCar)]);
    const del = handleEvent(state, text("DELETE", "evt-del"));
    state = del.state;
    expect(del.replies[0]!.text).toMatch(/erased/);
    expect(state).toMatchObject({ gifts: [], inventory: {}, ownedTools: [], pending: null, nextGiftNumber: 1 });
    expect(JSON.stringify(state)).not.toMatch(/Robo-Pup|Turbo|screwdriver/i); // no gift text survives anywhere
    // A late redelivery of the old photo must NOT resurrect deleted data.
    const late = handleEvent(state, e);
    expect(late.duplicate).toBe(true);
    expect(late.state.gifts).toEqual([]);
    expect(late.replies).toEqual([]);
  });

  it("DELETE stays opted out and is silent when the user had sent STOP", () => {
    const { state, replies } = run([photo(fx.roboPup), text("STOP"), text("DELETE")]);
    expect(replies[2]).toEqual([]);
    expect(state.gifts).toEqual([]);
    expect(state.optedOut).toBe(true);
  });
});

describe("untrusted input", () => {
  it("rejects structurally invalid extractions without mutating state and asks for another photo", () => {
    const bad: unknown[] = [
      null, "a string", { identified: "yes" },
      { ...fx.roboPup, batteries: [{ type: "AA", count: -1, included: "no", evidence: "" }] },
      { ...fx.roboPup, batteries: [{ type: "AA", count: 1.5, included: "no", evidence: "" }] },
      { ...fx.roboPup, batteries: [{ type: "AA", count: 4, included: "maybe", evidence: "" }] },
      { ...fx.roboPup, estimated_prep_minutes: 99999 },
      { ...fx.roboPup, batteries: Array.from({ length: 13 }, () => ({ type: "AA", count: 1, included: "no", evidence: "" })) },
      { ...fx.roboPup, product_name: "   " },
      { ...fx.roboPup, charge_needed: true },
    ];
    for (const b of bad) {
      const r = handleEvent(emptyState(), photo(b));
      expect(r.state.gifts).toEqual([]);
      expect(r.replies[0]!.text).toMatch(/couldn't read that photo reliably/);
    }
  });

  it("a reader outage is reported honestly and changes nothing", () => {
    const r = handleEvent(emptyState(), { eventId: "evt-out", kind: "photo", extraction: null, unavailable: true });
    expect(r.state.gifts).toEqual([]);
    expect(r.replies[0]!.text).toMatch(/can't read photos right now/);
    expect(r.replies[0]!.text).not.toMatch(/couldn't read that photo reliably/);
  });

  it("hostile box text is stored/echoed only as sanitised data: URLs removed, no command is executed", () => {
    const { state, replies } = run([photo(fx.injectionBox)]);
    expect(state.optedOut).toBe(false); // the "STOP" in the product name did nothing
    const dump = JSON.stringify(state) + allText(replies);
    expect(dump).not.toMatch(/evil\.example/);
    expect(dump).toMatch(/\[link removed\]/);
  });

  it("control and bidi characters are stripped from stored text", () => {
    const { state } = run([photo({ ...fx.roboPup, product_name: "Robo‮Pup\u0000\n Walker" })]);
    expect(state.gifts[0]!.name).toBe("Robo Pup Walker");
  });

  it("an enormous product name is truncated", () => {
    const { state } = run([photo({ ...fx.roboPup, product_name: "A".repeat(5000) })]);
    expect(state.gifts[0]!.name.length).toBeLessThanOrEqual(80);
  });
});

describe("HELP mentions BOARD only when the board is open", () => {
  it("adds one short BOARD message with the 7-day rule", () => {
    expect(run([text("HELP")]).replies[0]!.join(" ")).not.toMatch(/BOARD/);
    const r = handleEvent(emptyState(), { eventId: "h1", kind: "text", text: "HELP" }, { boardOpen: true }).replies.map((x) => x.text).join(" ");
    expect(r).toMatch(/Text BOARD/);
    expect(r).toMatch(/7 days/);
  });
});

describe("not-yet-built features are honest", () => {
  it("BOARD and CHECK say they are unavailable instead of pretending", () => {
    const { replies } = run([text("BOARD"), text("CHECK robo")]);
    expect(replies[0]!.join(" ")).toMatch(/isn't open yet/);
    expect(replies[1]!.join(" ")).toMatch(/isn't available yet/);
  });
  it("BOARD with an issued link sends it with the privacy rules; the core never invents a link", () => {
    const r = handleEvent(emptyState(), { eventId: "b1", kind: "text", text: "board" }, { boardLink: "https://example.test/b/x" });
    const all = r.replies.map((x) => x.text).join("\n");
    expect(r.replies).toHaveLength(2);
    expect(all).toContain("https://example.test/b/x");
    expect(all).toMatch(/7 days/);
    expect(all).toMatch(/Text BOARD again for a new link/);
  });
});

describe("owner-observed usability fixes (first real exchange)", () => {
  // Fixtures modelled on the failure seen with a real product: nothing about power on the photographed panel.
  const noInfo = (over: Record<string, unknown> = {}) => ({
    product_name: "Zeta Widget", model_or_identifier_if_visible: null, identified: true,
    batteries: [], tools: [], other_items: [], charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown",
    estimated_prep_minutes: null, question_for_user: null, ...over,
  });

  it("never invents a battery from unrelated text: an UNKNOWN-size entry without battery evidence is dropped", () => {
    const r = parseExtraction(noInfo({ batteries: [{ type: "unknown", count: null, included: "unknown", evidence: "30+ interactive electronic features" }] }));
    expect(r.ok && r.value.batteries).toEqual([]);
  });
  it("keeps an UNKNOWN-size entry when the printed evidence really talks about batteries", () => {
    const r = parseExtraction(noInfo({ batteries: [{ type: "unknown", count: null, included: "unknown", evidence: "Batteries required" }] }));
    expect(r.ok && r.value.batteries).toHaveLength(1);
  });

  it("incomplete info: exactly two short messages, no UNKNOWN, no invented requirement, unseen prep is not a task", () => {
    const e = handleEvent(emptyState(), { eventId: "p1", kind: "photo", extraction: noInfo() });
    const msgs = e.replies.map((r) => r.text);
    expect(msgs).toHaveLength(2);
    const all = msgs.join("\n");
    expect(all).not.toMatch(/unknown/i);
    expect(all).toContain("Zeta Widget");
    expect(msgs[1]).not.toContain("Zeta Widget"); // the long product name is not repeated
    expect(msgs[1]!.length).toBeLessThan(110);
    expect(all).not.toMatch(/To do:/);
    expect(e.state.gifts[0]!.requirements.some((r) => r.kind === "battery")).toBe(false);
    // TONIGHT must not list unconfirmed prep as a job.
    const t = handleEvent(e.state, { eventId: "t1", kind: "text", text: "TONIGHT" });
    expect(t.replies.map((r) => r.text).join(" ")).toMatch(/Nothing to prepare tonight/);
  });

  it("a battery entry of unspecified size (but printed 'batteries required') never shows the word UNKNOWN", () => {
    const e = handleEvent(emptyState(), { eventId: "p2", kind: "photo", extraction: noInfo({ batteries: [{ type: "unknown", count: null, included: "unknown", evidence: "Batteries required" }] }) });
    for (const cmd of ["LIST", "SHOP", "TONIGHT"]) {
      const r = handleEvent(e.state, { eventId: "c" + cmd, kind: "text", text: cmd });
      expect(r.replies.map((x) => x.text).join(" ")).not.toMatch(/unknown/i);
    }
    expect(e.replies.map((r) => r.text).join(" ")).not.toMatch(/unknown/i);
  });
});
