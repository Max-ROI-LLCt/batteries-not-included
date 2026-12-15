import {boardView,emptyState,handleEvent,type Extraction,type LookupFinding} from "../src/core";
import {newGift} from "../src/core/gifts";
import rows from "./editions.json";
import catalogue from "../src/lookup/public-editions.json";
export type PlanInput={products:string[];inventory:Record<string,number>;tools:string[]};
const norm=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[®™]/g,"").replace(/[^a-z0-9]+/g," ").trim();
export const supported=rows.map(({name,model})=>({name,model}));
const cells=/^(?:AAAA|AAA|AA|C|D|9V|CR[0-9]{4})$/;
export function parseInput(v:unknown,maximumProducts=8):PlanInput|undefined{
  if(!v || typeof v!=="object")return;
  const d=v as Record<string,unknown>;
  if(Object.keys(d).some(k=>!["products","inventory","tools"].includes(k)))return;
  if(!Array.isArray(d.products)||d.products.length<1||d.products.length>maximumProducts||!d.products.every(x=>typeof x==="string" && x.length>=2 && x.length<=220 && !/[<>\r\n]/.test(x)))return;
  const inventory=d.inventory??{},tools=d.tools??[];
  if(!inventory || typeof inventory!=="object" || Array.isArray(inventory) || Object.entries(inventory).length>20 ||
    !Object.entries(inventory).every(([k,v])=>cells.test(k) && Number.isSafeInteger(v) && v>=0 && v<=99))return;
  if(!Array.isArray(tools)||tools.length>12||!tools.every(t=>typeof t==="string" && /^[a-z][a-z -]{1,49}$/i.test(t)))return;
  return {products:d.products,inventory:Object.fromEntries(Object.entries(inventory).sort()),tools:[...new Set(tools.map(t=>t.toLowerCase()))].sort()};
}
function edition(query:string){
  return rows.find(r=>r.model.toLowerCase()===query.trim().toLowerCase()|| r.name.toLowerCase()===query.trim().toLowerCase() ||
    (!query.includes("://") && r.aliases.some(a=>norm(a)===norm(query))) || r.urls.includes(query));
}
export function identify(query:string){
  const r=edition(query);
  if(r)return {state:"exact",name:r.name,model:r.model,source:r.urls[0],coverage:"reviewed_power_and_installation"};
  const hits=catalogue.filter(r=>r.identity.sku===query.toUpperCase() || r.identity.url===query || norm(query)===norm(r.identity.name));
  return {state:hits.length===1?"catalog_match":hits.length?"ambiguous":"unresolved",candidates:hits.map(r=>({name:r.identity.name,model:r.identity.sku,source:r.identity.url})),coverage:"unpriced"};
}
export function identity(name:string,model:string|null):Extraction {
  return {identified:true,product_name:name,model_or_identifier_if_visible:model,batteries:[],tools:[],other_items:[],
      charge_needed:"unknown",assembly:"unknown",account_or_app_setup:"unknown",estimated_prep_minutes:null,question_for_user:null};
}
export function reviewedFinding(r:typeof rows[number]):LookupFinding {
    const base=identity(r.name,r.model);
    return {source:"manufacturer",canonicalName:r.name,url:r.manual,host:new URL(r.manual).hostname,document:true,manualSha256:r.sha256,
      optionalAccessories:r.optional,extraction:{...base,batteries:r.batteries,tools:r.tools,assembly:r.tools.length?"unknown":"yes",prep_evidence:{assemble:r.install}},advice:r.advice};
}
type ProductEvidence={name:string;model:string|null;identified:boolean;findings:LookupFinding[]};
export function household(input:PlanInput,products:ProductEvidence[]){
  let state=emptyState();
  for(const [i,product] of products.entries()){
    const g=newGift(state.nextGiftNumber++, "product-"+i,{...identity(product.name,product.model),identified:product.identified});
    state.gifts.push(g);
    for(const [j,finding] of product.findings.entries()){
      state=handleEvent(state,{kind:"lookup",eventId:`evidence-${i}-${j}`,giftId:g.id,finding}).state;
    }
  }
  for(const [type,count] of Object.entries(input.inventory))
    state=handleEvent(state,{kind:"text",eventId:"inventory-"+type,text:"I have "+count+" "+type}).state;
  for(const [i,tool] of input.tools.entries())state=handleEvent(state,{kind:"text",eventId:"tool-"+i,text:"I have a "+tool}).state;
  return state;
}
export const reviewLifetimeMs=7*86400000;
export function liveEdition(query:string,now:number){
  const r=edition(query);
  if(r && now>=Date.parse(r.reviewedAt) && now-Date.parse(r.reviewedAt)<=reviewLifetimeMs)return r;
}
function researchLabel(query:string){
  return query.startsWith("https://")?"Product at supplied URL":query;
}
export function delegationView(input:PlanInput, sources:Record<string,LookupFinding[]>,now:number){
  const evidence=input.products.map(query=>{
    const r=liveEdition(query,now);
    if(r)return {name:r.name,model:r.model,identified:true,identity:identify(query),findings:[reviewedFinding(r)],sources:r.evidence,scope:"reviewed_power_and_installation"};
    const findings=Object.hasOwn(sources,query)?sources[query]!:[];
    const match=identify(query);
    const documentModels=new Set(findings.flatMap(f=>f.verifiedDocumentModel?[f.verifiedDocumentModel]:[]));
    const model=documentModels.size===1?[...documentModels][0]!:null;
    const sourceName=(model && findings.find(f=>f.verifiedDocumentModel===model)?.canonicalName) || findings.find(f=>f.canonicalName)?.canonicalName;
    const name=sourceName??(match.state==="catalog_match"?match.candidates?.[0]?.name:undefined)??researchLabel(query);
    return {name,model,identified:!!sourceName || match.state==="catalog_match",
      identity:model?{state:"verified_document",name,model}:sourceName && match.state==="unresolved"?{state:"source_name",name:sourceName,edition:"unresolved"}:match,
      findings,sources:findings.map(f=>({
      url:f.url,documentSha256:f.manualSha256,passage:f.advice,requirements:f.extraction})),scope:findings.length?"partial":"unresolved"};
  });
  return {plan:boardView(household(input,evidence)),evidence:evidence.map(({findings,...row})=>row),
    unresolved:evidence.filter(r=>r.scope!=="reviewed_power_and_installation").map(r=>r.name),
    limitations:["Reviewed editions cover power and installation. Unknown facets remain open."]};
}
export function assess(input:PlanInput,now=Date.now()){
  const chosen=input.products.map(q=>liveEdition(q,now));
  const products=chosen.flatMap(r=>r?[{name:r.name,model:r.model,identified:true,findings:[reviewedFinding(r)]}]:[]);
  if(products.length!==chosen.length)return;
  const state=household(input,products);
  if(state.gifts.some(g=>{
    const cells=g.requirements.filter(r=>r.kind==="battery");
    return !cells.length || cells.some(r=>r.resolution!=="confirmed" || !r.count || r.included==="unknown" || r.conflictSources?.length) ||
      !g.requirements.some(r=>r.key==="prep:install" && r.resolution==="confirmed");
  }))return;
  return {scope:"power, included batteries, installation and associated tools for the specified editions",plan:boardView(state),
    evidence:chosen.map(r=>({model:r!.model,sources:r!.evidence,reviewedAt:r!.reviewedAt})),
    limitations:["Additional setup outside the disclosed scope is unassessed."],meters:{products:chosen.length,modelCalls:0,hostedSessions:0}};
}
