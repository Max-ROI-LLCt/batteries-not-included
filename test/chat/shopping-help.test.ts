import {describe,it,expect} from "vitest";
import {applyHelp,helpSupplies,refreshSupplies,HELP_TTL, type HelpState} from "../../src/chat/shopping-help";
import {emptyState,handleEvent,boardView} from "../../src/core";
import {roboPup} from "../fixtures/extractions";
function initial(){
 const privateHome=handleEvent(emptyState(),{kind:"photo",eventId:"g",extraction:roboPup}).state;
 const state:HelpState={owner:"parent",expires:HELP_TTL,supplies:helpSupplies(privateHome),events:{}};
 const act=(who:string,id:string,cmd:string)=>applyHelp(state,who,id,cmd,10);
 return {privateHome,state,act};
}
describe("supplies-only consensual invitation",()=>{
 it("binds one helper; private names and Board material stay outside the shared scope",()=>{
  const {act,state}=initial();expect(act("first","1","JOIN").message).toMatch(/4 still to find/);
  expect(act("second","1","JOIN").message).toMatch(/unavailable/);
  expect(JSON.stringify(state)).not.toMatch(/robo|walker|BOARD|photo/i);
  expect(act("first","2","RECEIVED 2 AA").stock).toBeUndefined();
  expect(act("first","3","CANNOT FIND AA").message).toMatch(/cannot find/);
  expect(act("first","4","FOUND 2 AAA").message).toMatch(/outside/);
 });
 it("reconciles owner edits without expanding the original invitation or exposing other supplies",()=>{
   const {privateHome,state,act}=initial();act("helper","1","JOIN");
   const changed=handleEvent(privateHome,{kind:"text",eventId:"drawer-edit",text:"I have 3 AA"}).state;
   refreshSupplies(state,helpSupplies(changed));
   expect(act("helper","2","HELPER LIST").message).toContain("1 still to find");
   expect(act("helper","3","FOUND 2 AA").message).toMatch(/does not match/);
   refreshSupplies(state,[{item:"AAA",requested:10,found:0,received:0,available:0,unavailable:false}]);
   expect(state.supplies.map(s=>s.item)).toEqual(["AA"]);
   expect(act("helper","4","HELPER LIST").message).toContain("0 still to find");
   refreshSupplies(state,[{item:"AA",requested:10,found:0,received:0,available:0,unavailable:false}]);
   expect(state.supplies[0]?.requested).toBe(4);
 });
 it("separates partial reports, receipt and available stock with exactly-once inventory",()=>{
  const {privateHome,state,act}=initial();act("first","1","JOIN");
  act("first","2","FOUND 3 AA");act("first","2","FOUND 3 AA");
  act("first","3","UNDO FOUND 1 AA");
  expect(state.supplies[0]!.found).toBe(2);
  expect(act("parent","4","AVAILABLE 2 AA").stock).toBeUndefined();
  act("parent","5","RECEIVED 2 AA");
  expect(privateHome.inventory).toEqual({});
  expect(act("first","6","UNDO FOUND 1 AA").message).toMatch(/does not match/);
  const accepted=act("parent","7","AVAILABLE 2 AA");
  expect(act("parent","7","AVAILABLE 2 AA")).toEqual(accepted);
  const event={kind:"shopping_help" as const,eventId:"7",...accepted};
  const result=handleEvent(privateHome,event);
  expect(handleEvent(result.state,event).state.inventory.AA).toBe(2);
  expect(boardView(result.state).shopping[0]!.toBuy).toBe(2);
  expect(act("parent","8","AVAILABLE 2 AA").stock).toBeUndefined();
  expect(applyHelp(state,"first","9","HELPER LIST",HELP_TTL).message).toMatch(/expired/);
 });
});
