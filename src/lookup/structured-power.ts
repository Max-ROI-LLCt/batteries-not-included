import {htmlToText} from "./page";
import type {BatterySpec,LookupFinding,OtherItemSpec,Tri} from "../core/types";

export interface PowerSpec {label:string; value:string; component?:true}
// Keep a complete label/value pair from one semantic row of a matched product.
// Only an edition-bound page can contribute a labeled list of component loads.
export function productPowerRows(html:string,edition="",brand="",allowComponentSection=false):PowerSpec[] {
  const words=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const subject=words(edition).split(" ").filter(w=>!words(brand).split(" ").includes(w)).join(" ");
  const sections=[...html.matchAll(/<(h[2-4])\b[^>]*>([^<>]{2,130})<\/\1>/gi)].filter(h=>subject && words(h[2]!)===subject+" specifications");
  const scoped=sections.length===1 ? html.slice(sections[0]!.index!+sections[0]![0].length).split(/<\/section>|<h[1-4]\b/i)[0]! : html;
  const clean=scoped.replace(/<(script|style|template|nav|footer|aside|form|blockquote)\b[^>]*>[\s\S]*?<\/\1>/gi," ")
    .split(/<h[1-6]\b[^>]*>\s*(?:(?:customer )?reviews|recommended products|related products|you (?:may|might) also|customers also|compare (?:products|models))/i)[0]!;
  const rows:PowerSpec[]=[];
  if(allowComponentSection){
    const lists=[...clean.matchAll(/<(p|h[2-5])\b[^>]*>\s*(?:<(?:strong|b)\b[^>]*>)?\s*(?:power requirements|power sources|battery requirements)\s*:?\s*(?:<\/(?:strong|b)>)?\s*<\/\1>\s*<ul\b[^>]*>([\s\S]{1,3500}?)<\/ul>/gi)];
    if(lists.length===1){
      const block=lists[0]![2]!;
      const entries=[...block.matchAll(/<li\b[^>]*>([\s\S]{1,350}?)<\/li>/gi)];
      if(entries.length && entries.length<=12 && entries.length===[...block.matchAll(/<li\b/gi)].length && !/<(?:ul|div|aside|table|a|li)\b/i.test(entries.map(m=>m[1]).join(" "))){
        for(const m of entries){
          const pair=/^([a-z][a-z0-9 -]{0,44}?)\s*:\s*(.{2,260})$/i.exec(htmlToText(m[1]!));
          if(!pair || /\b(?:total|combined|optional|additional|alternate|alternative|backup|spare|each|per|sold separately|accessor(?:y|ies)|replacement)\b/i.test(pair[1]!)){
            rows.length=0;break;
          }
          rows.push({label:pair[1]!,value:pair[2]!,component:true});
        }
      }
    }
  }
  const keep=(label:string,value:string)=>{
    label=label.trim().replace(/:$/,"").trim();value=value.trim();
    if(/^(?:battery type|power supply|power|power source)$/i.test(label) && value.length<=100)rows.push({label,value});
  };
  for(const m of clean.matchAll(/<(dt|th)\b[^>]*>([^<>]{1,65})<\/\1>\s*<(dd|td)\b[^>]*>([^<>]{1,130})<\/\3>/gi))
    keep(htmlToText(m[2]!),htmlToText(m[4]!));
  for(const m of clean.matchAll(/<li\b[^>]*>((?:(?!<li\b|<\/li>)[\s\S]){1,1200})<\/li>/gi)){
    const pair=[...m[1]!.matchAll(/<span\b[^>]*>([^<>]{1,165})<\/span>/gi)].map(s=>htmlToText(s[1]!));
    if(pair.length===2 && htmlToText(m[1]!)===pair.join(" "))keep(pair[0]!,pair[1]!);
  }
  return rows;
}
export function structuredPower(name:string,url:string,rows:PowerSpec[],editionModel?:string):LookupFinding|undefined {
  if(rows.some(row=>row.component))return componentPower(name,url,rows,editionModel);
  const distinct=new Map(rows.map(r=>[r.label.toLowerCase()+":"+r.value.toLowerCase(),r]));
  if(distinct.size!==1)return;
  const r=[...distinct.values()][0]!, evidence=r.label+": "+r.value;
  const cells=/^(\d{1,2})\s*[x×]\s*(AAA[A]?|AA|CR\d{4}|9V)\b(?:\s*\(\d(?:\.\d)?V\))?(?:\s*[-—]\s*UL [\dA-Z]+ certified)?$/i.exec(r.value);
  const bus=/^(?:USB bus power|USB bus[- ]powered)$/i.test(r.value);
  if((!cells || r.label.toLowerCase()!=="battery type" || +cells[1]!<1 || +cells[1]!>24) && !bus)return;
  return {source:"manufacturer",canonicalName:null,url,host:new URL(url).hostname,advice:bus?"Uses USB bus power.":undefined,
    extraction:{identified:true,product_name:name,model_or_identifier_if_visible:null,
      batteries:!bus && cells?[{type:cells[2]!.toUpperCase(),count:+cells[1]!,included:"unknown",evidence}]:[],tools:[],other_items:[],
      charge_needed:"unknown",assembly:"unknown",account_or_app_setup:"unknown",estimated_prep_minutes:null,question_for_user:null}};
}

// Whole clauses bind the load, use and inclusion to one named component.
// Unrecognized conditions cannot become a purchase.
const cellClause=/^(?:(?:requires?|uses?|takes?|powered by)\s+)?(\d{1,2})\s*(?:[x×]\s*)?["“]?(AAAA|AAA|AA|C|D|9V|CR\d{4})["”]?\s+(?:alkaline\s+|lithium\s+)?(?:batteries|battery|cells?)(?:\s+(for backup(?: power)?|for back-up(?: power)?|as (?:a )?backup|optional))?\s*(?:\((not included|sold separately|included|not supplied|supplied)\))?\.?$/i;
const adapterClause=/^(\d+(?:\.\d+)?\s*V\s+(?:AC|DC) adapt[eo]r|(?:AC|DC|power) adapt[eo]r)\s+for primary power\s*(?:\((included(?: (?:inside|in) [a-z -]{1,45})?|not included|sold separately)\))?\.?$/i;

function componentPower(name:string,url:string,rows:PowerSpec[],editionModel?:string):LookupFinding|undefined {
  const batteries:BatterySpec[]=[], otherItems:OtherItemSpec[]=[], optional:string[]=[], notes:string[]=[];
  if(rows.some(row=>!row.component))return;
  const byComponent=new Map<string,Set<string>>();
  for(const row of rows){
    const key=row.label.toLowerCase();
    const values=byComponent.get(key) ?? new Set<string>();
    values.add(row.value);
    byComponent.set(key,values);
  }
  for(const {label,value} of rows){
    const values=byComponent.get(label.toLowerCase());
    if(!values)continue;
    byComponent.delete(label.toLowerCase());
    if(values.size>1){
      otherItems.push({name:"power for "+label,count:null,included:"unknown",evidence:label+": "+[...values].join(" / ")});
      continue;
    }
    const clauses=value.split(/\s*;\s*/);
    const independentPrimary=clauses.some(clause=>adapterClause.test(clause)) &&
      clauses.every(clause=>adapterClause.test(clause) || cellClause.test(clause));
    for(const clause of clauses){
      const evidence=label+": "+clause;
      const cell=cellClause.exec(clause);
      if(cell){
        const count=Number(cell[1]),type=cell[2]!.toUpperCase();
        if(count<1 || count>24)return;
        const claim=cell[4]?.toLowerCase();
        const included:Tri=!claim?"unknown":claim==="included" || claim==="supplied"?"yes":"no";
        if(cell[3]){
          const role=cell[3].toLowerCase()==="optional" ? "" : " backup";
          if(role && !independentPrimary){
            notes.push(evidence+". Whether backup power is required for first use is unverified");
            otherItems.push({name:"backup power for "+label,count:null,included:"unknown",evidence});
            continue;
          }
          optional.push(label+role+": "+count+" "+type+" batteries ("+(included==="unknown"?"inclusion unverified":included==="yes"?"included":"not included")+")");
        }else batteries.push({component:label,count,type,included,evidence});
        continue;
      }
      const primary=adapterClause.exec(clause);
      if(primary){
        const included:Tri=!primary[2]?"unknown":/^included/i.test(primary[2])?"yes":"no";
        const rating=primary[1]!.replace(/(\d+)\.0+(?=\s*V)/i,"$1").replace(/(\d)\.(\d)/,"$1 point $2");
        otherItems.push({name:rating+" for "+label,count:1,included,evidence});
        notes.push(evidence);
        continue;
      }
      // Keep this component open without converting an unread condition into a purchase.
      const key="power for "+label;
      if(!otherItems.some(item=>item.name===key))otherItems.push({name:key,count:null,included:"unknown",evidence});
    }
  }
  if(!batteries.length && !otherItems.length && !optional.length)return;
  return {source:"manufacturer",canonicalName:null,url,host:new URL(url).hostname,
    componentPowerSection:true,optionalAccessories:optional,advice:notes.join(". ") || undefined,
    extraction:{identified:true,product_name:name,model_or_identifier_if_visible:editionModel??null,batteries,tools:[],other_items:otherItems,
      charge_needed:"unknown",assembly:"unknown",account_or_app_setup:"unknown",estimated_prep_minutes:null,question_for_user:null}};
}
