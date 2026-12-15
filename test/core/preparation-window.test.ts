import {describe,it,expect} from "vitest";
import {emptyState,handleEvent,parseCommand} from "../../src/core";
import {preparationWindow} from "../../src/core/preparation-window";
import {christmasCampaign} from "../../src/worker/landing";
import {kidTablet,roboPup} from "../fixtures/extractions";

describe("preparation within a time budget",()=>{
 it("allocates the same supplies as SHOP and separates parallel charge from manual work",()=>{
   let s=handleEvent(emptyState(),{eventId:"g1",kind:"photo",extraction:kidTablet}).state;
   s=handleEvent(s,{eventId:"g2",kind:"photo",extraction:roboPup}).state;
   const message="It is 9:30 Christmas Eve. I have 45 minutes. What do I need to do?";
   expect(parseCommand(message)).toEqual({type:"tonight",minutes:45});
   const response=handleEvent(s,{eventId:"t",kind:"text",text:message});
   const text=response.replies.map(r=>r.text).join(" ");
   expect(text).toMatch(/45-minute/);expect(text).toMatch(/parallel|while you work/);expect(text).toMatch(/4 AA/);
   expect(response.state.inventory).toEqual({});
 });
 it("only a confirmed manufacturer charge time establishes an over-budget charge",()=>{
   const s=handleEvent(emptyState(),{eventId:"g",kind:"photo",extraction:kidTablet}).state;
   const q=s.gifts[0]!.requirements.find(q=>q.name==="charge")!;
   q.evidence="Charge for 2 hours.";q.source="manufacturer";q.resolution="confirmed";
   expect(preparationWindow(s,45).join(" ")).toContain("120 min");
   q.evidence="Never charge for 12 hours.";expect(preparationWindow(s,45).join(" ")).not.toContain("720 min");
   q.evidence="Charge for 2 hours.";q.source="estimate";expect(preparationWindow(s,45).join(" ")).toContain("duration is unverified");
   q.done=true;expect(preparationWindow(s,45).join(" ")).not.toContain("connect the specified charger");
 });
 it("ends the December campaign by local date and keeps everyday branding the following year",()=>{
  const boundary=Date.parse("2026-12-26T05:30:00Z");
  expect(christmasCampaign(boundary,"America/Chicago")).toBe(true);
  expect(christmasCampaign(boundary,"America/New_York")).toBe(false);
  expect(christmasCampaign(Date.parse("2027-12-16T12:00:00Z"),"America/Chicago")).toBe(false);
 });
});
