// Free, single-source research. Only supported public product URLs can nominate a source.
import type {NativeDocuments} from "../src/luxor/native";
import {publisherLink} from "../src/core/publisher-link";
import {retailerListing} from "../src/core/listing";
import {createStagedResearch} from "../src/lookup/staged";
import {parseExtraction} from "../src/core/extraction";
export function researchTarget(raw:unknown){
 if(typeof raw!=="string" || raw.length>450)return;
 const lead=publisherLink(raw)??retailerListing(raw);
 if(!lead || lead.url!==raw)return;
 const name="name" in lead?lead.name:undefined;
 if(typeof name!=="string" || !name)return;
 return {url:lead.url,name,model:"model" in lead&&typeof lead.model==="string"?lead.model:null};
}
export async function researchPage(t:NonNullable<ReturnType<typeof researchTarget>>,read:typeof fetch=fetch,native?:NativeDocuments){
 let requests=0;
 const start=Date.now();
 const route=createStagedResearch({baseUrl:"",apiKey:"",deployment:"",searchTimeoutMs:1,fetchImpl:async(url,init)=>{
   if(requests>=2 || Date.now()-start>=5500 || init?.method && init.method!=="GET" || new URL(String(url)).origin!==new URL(t.url).origin)return new Response(null,{status:503});
   requests++;return read(url,init);
 }},{discover:async()=>({stage:"supplied_publisher",urls:[t.url]})},undefined,undefined,native);
 const v=await route.run({name:t.name,model:t.model,recovery:"opening-day needs",followup:!!native},async()=>false);
 const facts=[];
 for(let f=v.ok?v.finding:null;f && facts.length<6;f=f.supplement??null){
   const parsed=parseExtraction(f.extraction);
   if(f.source!=="estimate" && f.url && parsed.ok)facts.push({role:f.source,source:f.url,canonicalName:f.canonicalName,componentPowerSection:f.componentPowerSection,optionalAccessories:f.optionalAccessories,absent:f.absent,powerChoice:f.powerChoice,demoReplacement:f.demoReplacement,demoRecommendation:f.demoRecommendation,atUse:f.atUse,firmwareQuote:f.firmwareQuote,documentSha256:f.manualSha256,advice:f.advice,requirements:parsed.value});
 }
 return {state:facts.length?"partial_evidence":"unresolved",source:t.url,facts,stages:v.stages,requests,ms:Date.now()-start,modelCalls:0,nativeAttempted:v.stages?.some(s=>s.startsWith("native_"))??false,billable:false};
}
