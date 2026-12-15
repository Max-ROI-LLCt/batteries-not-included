import { describe, expect, it } from "vitest";
import { boardView, applyBoardAction } from "../../src/core/board";
import { computeReadiness, emptyState, handleEvent } from "../../src/core";
import { roboPup } from "../fixtures/extractions";
import type { HouseholdState } from "../../src/core/types";

function pair(drawer: number): HouseholdState {
  let s = emptyState();
  for (const id of ["first", "second"]) {
    s = handleEvent(s, {kind:"photo", eventId:id, extraction:roboPup}).state;
  }
  return handleEvent(s, {kind:"text", eventId:"stock", text:"I have "+drawer+" AA"}).state;
}
function need(s: HouseholdState) {
  return computeReadiness(s).shopping.find(r => r.name === "AA")?.toBuy;
}
describe("confirmed household battery installation", () => {
  it("uses four of six for the first gift, keeps two short for the second, and undoes once", () => {
    const s = pair(6);
    expect(need(s)).toBe(2);
    expect(applyBoardAction(s, {type:"installation",giftNumber:1,revision:0,source:"drawer"})).toEqual({ok:true});
    expect(s.inventory.AA).toBe(2);
    expect(need(s)).toBe(2);
    expect(boardView(s).gifts[0]?.batteryInstallation).toBe("installed");
    expect(applyBoardAction(s, {type:"installation",giftNumber:1,revision:0,source:"drawer"}).ok).toBe(false);
    expect(s.inventory.AA).toBe(2);
    const undo={type:"installation",giftNumber:1,revision:1,source:"undo"} as const;
    expect(applyBoardAction(s, undo).ok).toBe(true);
    expect(applyBoardAction(s, undo).ok).toBe(false);
    expect(s.inventory.AA).toBe(6);
    expect(need(s)).toBe(2);
  });
  it("requires a source and records separate cells without drawing stock or removing another gift's need", () => {
    let s=pair(0);
    const apply=(id:string,text:string)=>s=handleEvent(s,{kind:"text",eventId:id,text}).state;
    apply("plain","DONE 1 install");
    expect(need(s)).toBe(8);
    apply("drawer","DONE 1 install from my drawer");
    expect(need(s)).toBe(8);
    apply("separate","DONE 1 install with separate batteries");
    apply("separate","DONE 1 install with separate batteries");
    expect(s.inventory.AA ?? 0).toBe(0);
    expect(need(s)).toBe(4);
    apply("undo","UNDO 1 install");
    expect(need(s)).toBe(8);
    expect(s.inventory.AA ?? 0).toBe(0);
  });
  it("keeps a disputed requirement open and preserves the other gift's settled shopping line", () => {
    const s=pair(0);
    s.gifts[0]!.disputedBatterySizes=["AA"];
    expect(applyBoardAction(s,{type:"installation",giftNumber:1,revision:0,source:"separate"}).ok).toBe(false);
    expect(need(s)).toBe(4);
    expect(boardView(s).shopping.find(row=>row.item==="AA")?.unresolvedGifts).toContain(1);
    const note=handleEvent(s,{kind:"text",eventId:"note",text:"STORE LIST"}).replies.map(r=>r.text).join(" ");
    expect(note).toMatch(/Pick up 4 × AA/);
    expect(note).toMatch(/Check the box before buying: AA/);
  });
});
