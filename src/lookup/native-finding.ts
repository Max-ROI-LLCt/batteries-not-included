// The source graph and a printed cover must agree before any household mutation.
import type {LookupFinding} from "../core/types";
import type {NativeReading} from "../luxor/native";
import {pageFacts,readLiteral} from "./facts";

const words=(s:string)=>s.toLowerCase().normalize("NFKC").replace(/[^a-z0-9]+/g," ").trim();
export function nativeFinding(name:string,model:string|null,edition:string,url:string,reading:NativeReading):LookupFinding|undefined {
  if (reading.coverMethod!=="text") return;
  const title=words(edition), cover=" "+words(reading.cover)+" ";
  if (!title || !cover.includes(" "+title+" ") || (title.split(" ").length<2 && !/\d/.test(title))) return;
  if (model && !cover.includes(" "+words(model)+" ")) return;
  const [before,after=""]=cover.split(" "+title+" ");
  if (/\b(?:mini|ultra|deluxe|lite|pro|max)\s*$/.test(before??""))return;
  if (/^(?:plus|pro|mini|max|xl|lite|ultra|deluxe|bundle|v\d+)\b/.test(after)) return;
  const findings:LookupFinding[]=[];
  for (const row of reading.passages) {
    if(row.method!=="text")continue;
    if(row.facet==="extra"){
      // Retain the list, including alternatives. A new heading or note ends the list.
      const lines=row.text.split("\n");
      if(!/^(?:you will (?:also )?need|additional (?:materials|items) required|tools (?:required|needed))\s*:\s*$/i.test(lines.shift()??""))continue;
      const list:string[]=[];
      for(const line of lines){
        if(!line.trim() || /^(?:tips?|note|warning|optional)\b/i.test(line) || line.length>160)break;
        list.push(line.trim());
        const joined=list.join(" ");
        if(!/[,;:]$/.test(line) && (joined.match(/\(/g)?.length??0)<=(joined.match(/\)/g)?.length??0))break;
      }
      const material=list.join(" ").replace(/[.!]$/,"");
      if(!material || material.length>300 || /[<>?]|\b(?:optional|except|instead|unless|if|may)\b/i.test(material))continue;
      const evidence="You will need: "+material+".";
      const tools=material.split(/[,;]/).flatMap(raw=>{
        const item=raw.trim().replace(/\s*\([^()]*\)\s*$/,"");
        if(!/^(?:Phillips(?:[- ]head)? screwdriver|flat[- ]head screwdriver|ruler|nail file|hex key|scissors|pliers|tape measure|wire cutters)$/i.test(item))return [];
        return [{name:item.replace(/Phillips[- ]head/i,"Phillips"),evidence}];
      });
      findings.push({source:"manufacturer",url,host:new URL(url).hostname,manualSha256:reading.sha256,document:true,canonicalName:null,
        advice:"PDF page "+row.page+". "+evidence,extraction:{identified:true,product_name:name,model_or_identifier_if_visible:model,batteries:[],tools,other_items:[],
          charge_needed:"unknown",account_or_app_setup:"unknown",assembly:"unknown",estimated_prep_minutes:null,question_for_user:null}});
    } else if (row.facet==="power" && /^(?:(?:the )?(?:robot|remote(?: programmer)?|controller|camera|sensor|transmitter|receiver) )?requires? /i.test(row.text)) {
      // The independent cover supplied identity. Only this physical passage may supply facts.
      const identity=model??edition;
      const power=pageFacts(name,model,{url,text:identity+". "+row.text,editionName:edition,editionBound:true,pdf:true},true);
      if(power) findings.push({...power,document:true,manualSha256:reading.sha256,
        advice:["PDF page "+row.page+". "+row.text,power.advice].filter(Boolean).join(" ")});
    } else if (row.facet === "setup" && /^(?:this|the) (?:game|device|product|system) requires (?:the |an? )?[\w®™ -]{1,65} app (?:to (?:play|operate|set up)|for (?:setup|operation))\.$/i.test(row.text)) {
      findings.push({source:"manufacturer", url, host:new URL(url).hostname, document:true, manualSha256:reading.sha256, canonicalName:null,
        advice:"PDF page "+row.page+". "+row.text,
        extraction:{identified:true,product_name:name,model_or_identifier_if_visible:model,batteries:[],tools:[],other_items:[],
          charge_needed:"unknown",assembly:"unknown",account_or_app_setup:"yes",prep_evidence:{setup:row.text},
          estimated_prep_minutes:null,question_for_user:null}});
    } else {
      // A conditional power route is not a mandatory battery quantity. Preserve it as advice.
      const conditional=row.text.match(/(?:^|\n)(Use \d{1,2} (?:AA|AAA|AAAA|C|D|9V) batteries when operating (?:the )?[^.\n]{2,80} on battery power\.)/i);
      if(conditional){
        const finding=readLiteral({name,model},{url,text:conditional[1]!,editionName:edition,editionBound:true,specifications:[conditional[1]!]},true);
        if(finding) findings.push({...finding,document:true,manualSha256:reading.sha256});
      }
    }
  }
  return findings.reduceRight<LookupFinding|undefined>((next,f)=>({...f,supplement:next}),undefined);
}
