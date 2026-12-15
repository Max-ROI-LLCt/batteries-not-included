// This evidence inventory schedules research. Only the existing quote verifier and
// household engine have authority to create requirements or change a shopping list.
import type { LookupFinding } from "../core/types";
import { parseExtraction } from "../core/extraction";
import { reconcileBatteries } from "../core/battery-evidence";

const questions = {
  power: /power supply|power requirements|batter(?:y|ies) required|can be powered|power it from USB|external battery pack|no batteries|requires? .{0,24}batteries/i,
  demonstration:/demo(?:nstration)? (?:cells|batteries)|try[- ]me (?:batteries|mode)|for demonstration purposes/i,
  components:/remote programmer|battery compartments?|(?:remote|controller|transmitter|robot) (?:takes|uses|requires)/i,
  contents:/in the box|carton contents|what.s included|comes with (?:an? |the )|package contents/i,
  opening:/before (?:first|initial) use|getting started|on\s*\/\s*off switch|game setup|set up|quick start/i,
  provision: /in the box|included|sold separately|pre[- ]installed|package contents|supplied/i,
  alternatives:/alternative power|or (?:with |via )?(?:an? )?(?:external power|(?:AC|power) adapt[eor]+|battery pack)/i,
  supplies:/additional (?:materials|items)|you will (?:also )?need|required accessories/i,
  tools: /tools? required|tools? needed|screwdriver|no tools/i,
  assembly: /assembly|assemble|building instructions/i,
  charging: /charg(?:e|ing) (?:the |before|your)|first charge|charging time|fully charged/i,
  connectivity:/USB|Bluetooth|compatible (?:computer|device)|connect (?:to|the)|pair with/i,
  safety:/adult (?:supervision|installation|assembly)|secure the battery compartment|before allowing children/i,
  optional:/optional accessories|optional (?:cable|memory card)|sold separately as an accessory/i,
  software: /getting started|first use|to get started|connect .{1,40}(?:USB|computer)|download .{1,40}app|set.up instructions|data\/sync cable|USB data cable/i,
};
type Facet=keyof typeof questions;
type State="verified"|"verified_absent"|"not_applicable"|"unknown"|"conflicting";
export function openingCoverage(findings:readonly LookupFinding[],documents:readonly {text:string}[]=[]) {
  const state=Object.fromEntries(Object.keys(questions).map(k=>[k,"unknown"])) as Record<Facet,State>;
  const absent=new Set<Facet>();
  const issue=new Set<Facet>();
  const applicable=new Set<Facet>(["power"]);
  const observed=(text:string)=>{
    for(const [key,pattern] of Object.entries(questions))if(pattern.test(text))applicable.add(key as Facet);
  };
  for(const doc of documents)observed(doc.text.slice(0,180000));
  const known=new Set<Facet>();
  const claims=new Map<string,{tier:number;counts:Set<number>;inclusion:Set<string>}>();
  let batteryAbsent=false;
  for(const finding of findings) {
    for(let f:LookupFinding|undefined=finding;f;f=f.supplement){
      if(f.source==="estimate")continue;
      const parsed=parseExtraction(f.extraction);
      if(!parsed.ok)continue;
      const x=parsed.value;
      const batteries=reconcileBatteries(x.batteries,f.componentPowerSection);
      if(f.absent?.batteries){batteryAbsent=true;absent.add("power");}
      if(f.absent?.tools)absent.add("tools");
      if(f.absent?.assemble)absent.add("assembly");
      if(f.absent?.charge)absent.add("charging");
      if(f.absent?.setup)absent.add("software");
      if(f.advice)observed(f.advice);
      if(f.demoReplacement || f.demoRecommendation || /replace (?:the )?demo(?:nstration)? batteries with/i.test(f.advice??""))known.add("demonstration");
      if(batteries.length)applicable.add("provision");
      if(x.batteries.some(b=>b.component))applicable.add("components");
      const unclassifiedPower=f.componentPowerSection && x.other_items.some(item=>item.count===null);
      if(!unclassifiedPower && batteries.length && (f.componentPowerSection || batteries.some(b=>b.parts && b.parts.length>=2)) &&
          batteries.every(b=>b.count!==null))known.add("components");
      if(f.atUse || f.firmwareQuote)known.add("opening");
      if(x.other_items.some(i=>i.included==="yes") || /\bIn the box: [^.!?]+/i.test(f.advice??""))known.add("contents");
      for(const b of batteries){
        const tier=f.source==="manufacturer"?2:1;
        let pair=claims.get(b.type);
        if(pair && tier<pair.tier)continue;
        if(!pair || tier>pair.tier){pair={tier,counts:new Set(),inclusion:new Set()};claims.set(b.type,pair);}
        if(b.count!==null)pair.counts.add(b.count);
        if(b.included!=="unknown")pair.inclusion.add(b.included);
        else if(b.parts?.length && b.parts.every(p=>p.included && p.included!=="unknown"))pair.inclusion.add("partially supplied");
      }
      if(f.absent?.batteries || f.powerChoice || !unclassifiedPower && batteries.length && batteries.every(b=>b.count!==null))known.add("power");
      if(f.absent?.batteries || f.powerChoice || !unclassifiedPower && batteries.length && batteries.every(b=>b.included!=="unknown" || b.parts?.length && b.parts.every(p=>p.included && p.included!=="unknown")))known.add("provision");
      if(f.powerChoice)known.add("alternatives");
      if(f.optionalAccessories?.length)known.add("optional");
      if(x.other_items.length)known.add("supplies");
      if(f.advice && questions.connectivity.test(f.advice))known.add("connectivity");
      if(x.prep_evidence?.assemble && questions.safety.test(x.prep_evidence.assemble))known.add("safety");
      if(x.tools.length)known.add("tools");
      if(x.assembly==="yes")known.add("assembly");
      if(x.charge_needed==="yes")known.add("charging");
      if(x.account_or_app_setup==="yes")known.add("software");
    }
  }
  for(const facet of known)state[facet]="verified";
  for(const facet of absent)state[facet]=known.has(facet) && facet!=="power" ? "conflicting" : "verified_absent";
  if(batteryAbsent && !claims.size)for(const facet of ["provision","components","demonstration"] as const)state[facet]="not_applicable";
  for(const group of claims.values()){
    if(group.counts.size>1 || batteryAbsent && group.counts.size){issue.add("power");issue.add("provision");}
    if(group.inclusion.size>1)issue.add("provision");
    if(group.counts.size===0 && !issue.has("power"))state.power="unknown";
    if(group.inclusion.size===0 && !issue.has("provision"))state.provision="unknown";
  }
  for(const facet of issue)state[facet]="conflicting";
  const open=(Object.keys(questions) as Facet[]).filter(k=>state[k]==="unknown" || state[k]==="conflicting");
  return {state,open,priority:open.filter(k=>applicable.has(k) || state[k]==="conflicting")};
}
export function evidenceGaps(findings:readonly LookupFinding[]):Facet[]{
  return openingCoverage(findings).open;
}
export function documentUtility(text:string,gaps:readonly Facet[],priority:readonly Facet[]=[]):number {
  // Boilerplate and the number of repetitions must not give a long manual priority.
  const body=text.slice(0,180000).split(/(?<=[.?!])\s+|\n+/).filter(line=>!/recycl|dispose of|do not mix|FCC rules|warranty period/i.test(line)).join(" ");
  return gaps.filter(gap=>questions[gap].test(body)).reduce((score,gap)=>score+(priority.includes(gap)?3:1),0);
}
