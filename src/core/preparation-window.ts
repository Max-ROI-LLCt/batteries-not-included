// Budget-aware planning uses the same facts as SHOP. It never turns a model estimate
// into an installation time or a manufacturer's charging promise.
import {computeReadiness,computeTonight} from "./readiness";
import type {Gift,HouseholdState} from "./types";
function chargeMinutes(gift:Gift):number|undefined{
 const claim=gift.requirements.find(r=>r.kind==="prep" && r.name==="charge" && r.resolution==="confirmed" && r.source==="manufacturer");
 if(!claim || /\b(?:do not|never|no longer than|maximum|at most|up to|between)\b|\d\s*[-–]\s*\d/i.test(claim.evidence))return;
 const m=/\b(?:charg(?:e|ing)(?:\s+(?:for|takes?|time|approximately|about|at least))?\s*[:=]?\s*)(\d+(?:\.\d+)?)\s*(minutes?|hours?)\b/i.exec(claim.evidence);
 if(!m)return;
 const n=Number(m[1])*(m[2]!.toLowerCase().startsWith("hour")?60:1);return n>0 && n<=7*1440?n:undefined;
}
export function preparationWindow(household:HouseholdState,minutes:number):string[]{
 const ready=computeReadiness(household),tonight=computeTonight(household);
 if(!household.gifts.length)return ["Your household list is empty. Send a product name or photo to plan your time."];
 const groups:{start:string[];active:string[];blocked:string[];later:string[]}={start:[],active:[],blocked:[],later:[]};
 for(const gift of household.gifts){
  const tag="Gift "+gift.number+" "+gift.name;
  const statuses=ready.statuses.filter(s=>s.giftNumber===gift.number);
  const needs=statuses.filter(s=>s.shortfall>0).map(s=>s.shortfall+" "+s.label+(gift.requirements.find(r=>r.key===s.key)?.resolution==="confirmed"?"":" (estimated; verify before buying)"));
  const tools=ready.tools.filter(t=>!t.owned&&t.giftNumbers.includes(gift.number)).map(t=>t.name);
  const tasks=tonight.jobs.filter(j=>j.giftNumber===gift.number);
  if(needs.length)groups.blocked.push(tag+": get "+needs.join(", ")+".");
  if(tools.length)groups.blocked.push(tag+": have "+tools.join(", ")+" available for the work that needs it.");
  if(statuses.some(s=>s.state==="unresolved"))groups.blocked.push(tag+": verify open requirements before buying or marking it ready.");
  for(const job of tasks){
   if(job.job==="charge"){
    const duration=chargeMinutes(gift);
    groups.start.push(tag+": connect the specified charger if available. Charging can run while you work on another item.");
    if(duration && duration>minutes)groups.later.push(tag+": the manufacturer specifies "+duration+" min of charging. Starting that cycle now would exceed this window.");
    else if(duration)groups.active.push(tag+": manufacturer charging time "+duration+" min. Current charge is unknown.");
    else groups.later.push(tag+": charging duration is unverified. Check the charge indicator before relying on it.");
   }else if(needs.length||tools.length)groups.later.push(tag+": "+job.label+" once the supplies and tools it needs are available.");
   else groups.active.push(tag+": "+job.label+(job.job==="setup"?" once the device can power on.":"."));
  }
 }
 const lines=["Your "+minutes+"-minute preparation window."];
 for(const [key,label] of [["start","Start now"],["active","Hands-on work"],["blocked","Blockers"],["later","May extend beyond this window"]] as const)
  if(groups[key].length)lines.push(label+":",...groups[key]);
 if(lines.length===1)lines.push("No open preparation work is recorded for this household.");
 if(tonight.estimatedMinutes>0)lines.push("Existing estimate across gifts: "+tonight.estimatedMinutes+" min. This is an estimate, not a guaranteed finish time.");
 return lines;
}
