import { describe, expect, it } from "vitest";
import { emptyState, handleEvent } from "../../src/core";
import { cleanClientState, publicClientState } from "../../src/brain/state";

const fresh = () => emptyState();
describe("cleanClientState", () => {
  it("absent -> a fresh household that never touches the public feed", () => {
    const s = cleanClientState(undefined, fresh)!;
    expect(s.gifts).toEqual([]);
    expect(s.mirrorOptOut).toBe(true);
  });
  it("round-trips a real state and drops delivery bookkeeping", () => {
    const x = { product_name: "Zeta", model_or_identifier_if_visible: null, identified: true, batteries: [{ type: "AA", count: 2, included: "no", evidence: "Requires 2 AA batteries" }], tools: [], other_items: [], charge_needed: "no", account_or_app_setup: "no", assembly: "no", estimated_prep_minutes: null, question_for_user: null };
    const s = handleEvent(fresh(), { eventId: "p", kind: "photo", extraction: x }).state;
    const back = cleanClientState(JSON.parse(JSON.stringify(publicClientState(s))), fresh)!;
    expect(back.gifts[0]!.name).toBe("Zeta");
    expect(back.events).toEqual([]);
    expect(back.gifts[0]!.requirements[0]).toMatchObject({ name: "AA", count: 2 });
  });
  it.each([
    ["wrong version", { version: 2, gifts: [], nextGiftNumber: 1 }],
    ["gifts not an array", { version: 1, gifts: {}, nextGiftNumber: 1 }],
    ["too many gifts", { version: 1, gifts: Array.from({ length: 13 }, () => ({})), nextGiftNumber: 1 }],
    ["bad requirement enum", { version: 1, nextGiftNumber: 2, gifts: [{ id: "g", number: 1, name: "n", identified: true, identifier: null, question: null, estimatedPrepMinutes: null, requirements: [{ key: "k", kind: "evil", name: "n", count: null, included: "yes", source: "user", evidence: "", resolution: "confirmed", done: false }] }] }],
    ["negative count", { version: 1, nextGiftNumber: 2, gifts: [{ id: "g", number: 1, name: "n", identified: true, identifier: null, question: null, estimatedPrepMinutes: null, requirements: [{ key: "k", kind: "battery", name: "AA", count: -5, included: "no", source: "user", evidence: "", resolution: "confirmed", done: false }] }] }],
    ["array instead of object", []],
  ])("rejects %s", (_n, raw) => expect(cleanClientState(raw, fresh)).toBeNull());
  it("a client can never smuggle in a pending lookup or extra fields", () => {
    const g = { id: "g1", number: 1, name: "Zeta", identified: true, identifier: null, question: null, estimatedPrepMinutes: null, lookup: "pending", evil: "x", requirements: [] };
    const s = cleanClientState({ version: 1, nextGiftNumber: 2, gifts: [g], inventory: {}, ownedTools: [], pending: null }, fresh)!;
    expect(s.gifts[0]!.lookup).toBeUndefined();
    expect(JSON.stringify(s)).not.toContain("evil");
  });
  it("drops a pending question that points at no gift, and non-positive inventory", () => {
    const s = cleanClientState({ version: 1, nextGiftNumber: 1, gifts: [], inventory: { AA: 0, AAA: 3 }, ownedTools: [], pending: { giftId: "ghost", question: "q" } }, fresh)!;
    expect(s.pending).toBeNull();
    expect(s.inventory).toEqual({ AAA: 3 });
  });
});

it("returns the product's source with EVIDENCE after a browser round trip", () => {
  const example = { identified: true, product_name: "Example", model_or_identifier_if_visible: "Ex123",
    batteries: [{type: "AA", count: 2, included: "no", evidence: "Requires two AA batteries."}],
    tools: [], other_items: [], charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown",
    estimated_prep_minutes: null, question_for_user: null };
  const state = handleEvent(fresh(), {kind: "photo", eventId: "synthetic", extraction: example}).state;
  const page = "https://manufacturer.example/manuals/Ex123.pdf";
  state.gifts[0]!.sourcePage = {url: page, host: "manufacturer.example", region: null, kind: "manufacturer"};
  const restored = cleanClientState(publicClientState(state), fresh)!;
  const turn = handleEvent(restored, {kind: "text", eventId: "inspect", text: "EVIDENCE 1"});
  expect(turn.replies.map(r => r.text).join(" ")).toContain(page);
});

it("keeps the household usable when a browser supplies a private or unsafe source link", () => {
  const state = handleEvent(fresh(), {kind: "photo", eventId: "synthetic", extraction: {
    identified: true, product_name: "Sample", model_or_identifier_if_visible: null, batteries: [], tools: [],
    other_items: [], charge_needed: "unknown", account_or_app_setup: "unknown", assembly: "unknown",
    estimated_prep_minutes: null, question_for_user: null,
  }}).state;
  for (const url of ["https://127.0.0.1/guide", "https://manual.example/doc?X-Amz-Signature=sample", "http://manual.example/doc"]) {
    state.gifts[0]!.sourcePage = {url, host: "untrusted", region: null};
    const clean = cleanClientState(publicClientState(state), fresh);
    expect(clean?.gifts).toHaveLength(1);
    expect(clean!.gifts[0]!.sourcePage).toBeUndefined();
  }
});
