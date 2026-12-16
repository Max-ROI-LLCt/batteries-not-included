// Jobs freeze the result at free preflight. Only independently reviewed public source material enters paid output.
import briefs from "./manual-briefs.json";
import accessories from "./accessory-specs.json";
import {assess,household,identity,liveEdition,parseInput,reviewedFinding,reviewLifetimeMs} from "./plan";
import {boardView,type LookupFinding} from "../src/core";
import {isOffer,offerTerms,type Offer} from "./offers";

interface Citation {page:number; quote:string}
interface Brief {
 model:string; source:string; sha256:string; pages:number; reviewedAt:string;
 power:{component:string;size:string;quantity:number;included:"yes"|"no";demo:boolean|null;replacement:string;standard:string|null}[];
 supplies?:{component:string;item:string;quantity:number;included:"yes"|"no"}[];
 tools:string[]; setup:Citation[]; evidence:Record<string,Citation>;missing:string[];
}
const library:Brief[]=briefs as unknown as Brief[];
export const manualCoverage=library.map(({model,source,pages})=>({model,source,pages}));
const model=(q:unknown)=>typeof q==="string"?q.toUpperCase().trim():"";
function manual(query:unknown,now:number){
 const row=library.find(r=>r.model===model(query));
 if(row && now>=Date.parse(row.reviewedAt) && now<Date.parse(row.reviewedAt)+reviewLifetimeMs)return row;
}
function only(input:Record<string,unknown>,keys:string[]){
 return Object.keys(input).every(key=>keys.includes(key));
}
function finding(r:Brief):LookupFinding {
 const base=identity(r.model,r.model);
 const claim=r.power[0];
 return {source:"manufacturer",url:r.source,host:new URL(r.source).hostname,canonicalName:r.model,document:true,manualSha256:r.sha256,
  ...(claim?.replacement==="required"?{demoReplacement:{type:claim.size,count:claim.quantity,quote:r.evidence.replacement!.quote}}:{}),
  extraction:{...base,batteries:r.power.map(b=>({type:b.size,count:b.quantity,included:b.included,evidence:r.evidence.power!.quote})),
   other_items:(r.supplies??[]).map(s=>({name:s.item,count:s.quantity,included:s.included,evidence:r.evidence.power!.quote})),
   tools:r.tools.map(name=>({name,evidence:r.evidence.tools!.quote})),assembly:r.evidence.assembly?"yes":"unknown",prep_evidence:r.evidence.assembly?{assemble:r.evidence.assembly.quote}:{}},
  advice:r.setup.map(s=>s.quote).join(" ")};
}
function manualCsv(rows:Brief[]){
 // Nested fields stay lossless; all rows have the same documented manual-brief fields.
 const columns=["model","source","sha256","pages","power","supplies","tools","setup","evidence","missing"] as const;
 const escape=(v:unknown)=>'"'+(typeof v==="string"?v:JSON.stringify(v??null)).replaceAll('"','""')+'"';
 return [columns.join(","),...rows.map(r=>columns.map(k=>escape(r[k])).join(","))].join("\r\n")+"\r\n";
}
type Stage={offer:Offer;result:Record<string,unknown>;expires:number;limitations:string[]};
export function stageOffer(input:Record<string,unknown>,now:number):Stage|undefined {
 if(!isOffer(input.offer) || input.offer==="plan")return;
 let sourceDeadline=now+2*60*60*1000;
 const id=input.offer, until=(rows:Brief[])=>Math.min(sourceDeadline,...rows.map(r=>Date.parse(r.reviewedAt)+reviewLifetimeMs));
 const finish=(result:Record<string,unknown>,rows:Brief[],limitations:string[]):Stage=>({offer:id,result:{scope:offerTerms(id).scope,...result,limitations,
  meters:{modelCalls:0,searchCalls:0,hostedSessions:0,marginalProviderCharge:null,sourceCurationCost:null}},expires:until(rows),limitations});
 if(id==="manual"){
  const r=manual(input.product,now);
  if(!r||!only(input,["offer","product"]))return;
  return finish({record:r},[r],r.missing);
 }
 if(id==="catalog"){
  const sku=input.products;
  if(!only(input,["offer","products"])||!Array.isArray(sku)||sku.length!==25||new Set(sku.map(model)).size!==25)return;
  const rows=sku.map(q=>manual(q,now)).filter((r):r is Brief=>!!r);
  if(rows.length!==25||new Set(rows.map(r=>r.sha256)).size!==25)return;
  return finish({records:rows,csv:manualCsv(rows),singlePrice:"0.10",total:"2.00",saving:"0.50",reviewQueue:rows.map(r=>({model:r.model,open:r.missing}))},rows,["Each record covers the cited edition and public manual. Review the flagged fields before downstream recommendations."]);
 }
 if(id==="fit"){
  if(!only(input,["offer","product","accessory"]))return;
  const r=manual(input.product,now),a=accessories.find(a=>a.model===model(input.accessory));
  const b=r?.power[0];
  if(!r||!a||!b?.standard||!r.evidence.install)return;
  const match=b.standard===a.standard;
  return finish({product:r.model,accessory:a.model,decision:match?"matches_documented_cell_specification":"blocking_mismatch",
   requirement:{designation:b.standard,quantity:b.quantity},accessoryDesignation:a.standard,
   evidence:[{source:r.source,sha256:r.sha256,...r.evidence.install},{source:a.source,sha256:a.sha256,...a.evidence}]},[r],
    ["The comparison covers the documented cell designation. Pack quantity, charge and condition are outside this check."]);
 }
 if(id==="resolve"){
  if(!only(input,["offer","claim","editions","acceptUnresolved"])||input.claim!=="battery_size"||typeof input.acceptUnresolved!=="boolean"||!Array.isArray(input.editions)||input.editions.length<2||input.editions.length>3)return;
  const rows=input.editions.map(m=>manual(m,now)).filter((r):r is Brief=>!!r);
  if(rows.length!==input.editions.length||rows.reduce((n,r)=>n+r.pages,0)>60||new Set(rows.map(r=>r.sha256)).size!==rows.length||rows.some(r=>!r.power.length))return;
  // Bound comparison to published claims. Distinct unrelated SKUs do not establish an edition conflict.
  const conflict=editionConflicts.find(f=>f.models.length===rows.length&&f.models.every(m=>rows.some(r=>r.model===m)));
  if(!conflict)return;
  const agree=new Set(rows.map(r=>r.power[0]!.size)).size===1;
  if(!agree&&!input.acceptUnresolved)return;
  return finish({family:conflict.family,claim:"battery_size",decision:agree?"common_requirement":"depends_on_edition",
   findings:rows.map(r=>({edition:r.model,requirement:r.power,source:r.source,sha256:r.sha256,...r.evidence.power})),question:agree?null:"Which of the listed models do you have?"},rows,
   ["Each source applies only to its identified edition. A buyer who cannot distinguish the editions must leave the shopping quantity open."]);
 }
 if(!only(input,["offer","products","inventory","tools"]))return;
 const {offer:requestedOffer,...rest}=input;
 const plan=parseInput(rest,10);
 if(!plan)return;
 // Reuse the cheaper plan for a two-line household covered by that exact assessment.
 if(plan.products.length<=2){
  const simpler=assess(plan,now);
  if(simpler)return {offer:"plan",result:simpler,expires:Math.min(now+900000,...simpler.evidence.map(r=>Date.parse(r.reviewedAt)+reviewLifetimeMs)),limitations:simpler.limitations};
 }
 const reviewed:Brief[]=[],docs:unknown[]=[],resolved:Parameters<typeof household>[1]=[];
 for(const q of plan.products){
  const r=manual(q,now),legacy=liveEdition(q,now);
  if(r){reviewed.push(r);docs.push({model:r.model,source:r.source,sha256:r.sha256,passages:r.evidence});resolved.push({name:r.model,model:r.model,identified:true,findings:[finding(r)]});}
  else if(legacy){sourceDeadline=Math.min(sourceDeadline,Date.parse(legacy.reviewedAt)+reviewLifetimeMs);docs.push({model:legacy.model,sources:legacy.evidence});resolved.push({name:legacy.name,model:legacy.model,identified:true,findings:[reviewedFinding(legacy)]});}
  else return;
 }
 const state=household(plan,resolved);
 // A verified source is insufficient if normalization drops its quantity or inclusion.
 // Decline the sale if the household engine does not preserve a reviewed consumable.
 for(const [index,g] of state.gifts.entries()){
  const r=manual(plan.products[index],now);
  if(!r)continue;
  for(const cell of r.power){
   const need=g.requirements.find(x=>x.kind==="battery" && x.name===cell.size);
   if(!need || need.resolution!=="confirmed" || cell.quantity!==need.count || cell.included!==need.included ||
     (cell.replacement==="required" && !need.demoReplacement))return;
  }
 }
 const view=boardView(state);
 return finish({plan:view,evidence:docs,duplicateLines:resolved.filter((x,i)=>resolved.findIndex(y=>x.model===y.model)<i).map(x=>x.model),
  setupOrder:["Confirm required supplies and tools.","Follow each product’s cited installation and assembly steps."],
  installation:reviewed.map(r=>({model:r.model,steps:r.setup}))},reviewed,["Repeated product lines represent separate units. Inventory is allocated once. Charging and setup durations are unassessed."]);
}
// Source-reviewed comparison families. Each answer still requires both in-date, edition-bound manuals.
// Candidate edition pairs are separate from the generic comparison algorithm.
import editionConflicts from "./edition-conflicts.json";
