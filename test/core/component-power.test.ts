import { describe, expect, it } from "vitest";
import { boardView, emptyState, handleEvent, type BatterySpec, type HouseholdState } from "../../src/core";
import { normalizeSavedGift, applyManufacturerBatteries } from "../../src/core/gifts";
import { cleanClientState, publicClientState } from "../../src/brain/state";
import { roboPup } from "../fixtures/extractions";

const robot: BatterySpec = { type:"AAA", count:3, included:"no", evidence:"Botley requires (3) three AAA batteries." };
const remote: BatterySpec = { type:"AAA", count:2, included:"no", evidence:"The Remote Programmer requires (2) two AAA batteries." };
const total: BatterySpec = { type:"AAA", count:5, included:"no", evidence:"Requires five AAA batteries (not included)." };
function photo(rows: BatterySpec[]) {
  return handleEvent(emptyState(), {kind:"photo",eventId:"label",extraction:{...roboPup,batteries:rows}}).state;
}
function text(s: HouseholdState, command: string, id=command) {
  return handleEvent(s,{kind:"text",eventId:id,text:command});
}
const line=(s: HouseholdState)=>boardView(s).shopping.find(l=>l.item==="AAA");
const roundTrip=(s: HouseholdState)=>cleanClientState(JSON.parse(JSON.stringify(publicClientState(s))),emptyState)!;

describe("component battery evidence in a household",()=>{
  it("adds named components once and reconciles the published total in either order",()=>{
    for(const rows of [[robot,remote],[remote,robot],[total,robot,remote],[robot,remote,total,remote]]){
      const s=text(photo(rows),"I have 2 AAA").state;
      expect(line(s)).toMatchObject({needed:5,owned:2,toBuy:3});
      expect(text(s,"SHOP").replies.map(r=>r.text).join(" ")).toMatch(/buy 3/);
      const list=text(s,"LIST").replies.map(r=>r.text).join(" ");
      expect(list).toContain("3 for Botley");expect(list).toContain("2 for Remote Programmer");
      expect(line(roundTrip(s))).toEqual(line(s));
    }
  });
  it("does not impose explicitly optional backup cells or assume an unverified component",()=>{
    const note={type:"AAA",count:2,included:"no" as const,evidence:"Optional backup batteries: two AAA batteries."};
    const s=photo([robot,remote,note]);
    expect(line(s)?.needed).toBe(5);
    expect(line(photo([robot, remote, { ...note, evidence: "The display takes two AAA batteries for backup only." }]))?.needed).toBe(5);
    expect(text(s,"LIST").replies.map(r=>r.text).join(" ")).toContain(note.evidence);
    expect(roundTrip(s).gifts[0]?.optionalPowerNotes).toContain(note.evidence);
    const questionable=photo([{...remote,component:"Sensor"}, robot]);
    expect(line(questionable)).toMatchObject({needed:0,unresolvedGifts:[1]});
  });
  it("keeps disagreement unresolved and does not use a single unscoped duplicate as another device",()=>{
    const contradictory=photo([robot,remote,{...total,count:4,evidence:"Requires four AAA batteries, not included."}]);
    expect(contradictory.gifts[0]?.requirements.find(r => r.kind === "battery")?.evidence).toContain("Requires four AAA");
    expect(line(contradictory)).toMatchObject({needed:0,unresolvedGifts:[1]});
    expect(text(contradictory,"DONE 1 INSTALL WITH SEPARATE BATTERIES").state.gifts[0]?.installation).toBeUndefined();
    expect(line(photo([total,total]))?.needed).toBe(5);
    expect(line(photo([{...total,evidence:"The camera requires five AAA batteries, not included."}]))?.needed).toBe(5);
  });
  it("allocates only missing cells for mixed included components and reverses a drawer installation once",()=>{
    let s=photo([{...robot,included:"yes",evidence:"Botley requires three AAA batteries (included)."},remote]);
    s=text(s,"I have 3 AAA").state;
    expect(line(s)).toMatchObject({needed:2,owned:3,toBuy:0});
    s=text(s,"DONE 1 INSTALL FROM MY DRAWER","install").state;
    expect(s.inventory.AAA).toBe(1);expect(s.gifts[0]?.installation?.cells).toEqual({AAA:2});
    s=roundTrip(s);expect(line(s)).toBeUndefined();
    s=text(s,"UNDO 1 INSTALL","undo").state;s=text(s,"UNDO 1 INSTALL","repeat").state;
    expect(s.inventory.AAA).toBe(3);expect(line(s)?.needed).toBe(2);
  });
  it("recovers stored duplicate size keys if their original evidence survives",()=>{
    const s=photo([total]); const req=s.gifts[0]!.requirements.find(r=>r.kind==="battery")!;
    s.gifts[0]!.requirements=[{...req,count:3,evidence:robot.evidence},{...req,count:2,evidence:remote.evidence}];
    s.gifts[0]=normalizeSavedGift(s.gifts[0]!);expect(line(s)?.needed).toBe(5);
    expect(normalizeSavedGift(s.gifts[0]!)).toEqual(s.gifts[0]);
  });
  it("a subsequent manufacturer CHECK for the remote alone cannot replace five cells with two",()=>{
    const s=photo([robot,remote]);
    s.gifts[0]=applyManufacturerBatteries(s.gifts[0]!,[{type:"AAA",count:2,included:"no",quote:remote.evidence}]).gift;
    expect(line(s)?.needed).toBe(5);
  });
  it("keeps per-sensor quantities open when the number of sensors is missing", () => {
    const state = photo([{ ...remote, evidence: "Each sensor requires two AAA batteries." }]);
    expect(line(state)).toMatchObject({ needed: 0, unresolvedGifts: [1] });
  });
  it("keeps an estimate visible even beside a confirmed component, in either order", () => {
    const estimated = { ...remote, source: "estimate" as const };
    for (const rows of [[robot, estimated], [estimated, robot]]) {
      const row = photo(rows).gifts[0]!.requirements.find(r => r.kind === "battery");
      expect(row?.resolution).toBe("estimated");
    }
  });
});

it("moves an older saved optional backup entry out of required shopping without adding cells", () => {
  const s = photo([total]);
  const mandatory = s.gifts[0]!.requirements.find(r => r.kind === "battery")!;
  const legacy = { ...mandatory, key: "battery:AA", name: "AA", count: 2, evidence: "Optional backup batteries: two AA cells." };
  s.gifts[0]!.requirements.push(legacy);
  s.gifts[0] = normalizeSavedGift(s.gifts[0]!);
  expect(boardView(s).shopping.map(row => row.item)).toEqual(["AAA"]);
  expect(s.gifts[0]!.optionalPowerNotes).toContain(legacy.evidence);
  expect(s.inventory).toEqual({});
  expect(normalizeSavedGift(s.gifts[0]!)).toEqual(s.gifts[0]!);
});
