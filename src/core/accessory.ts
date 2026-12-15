// Keep only self-contained statements about the exact named edition. A family
// heading, question or neighbouring edition cannot settle an accessory purchase.
import { normalizeName } from "./text";

export function editionAccessoryAdvice(name:string, passages:readonly string[]):string[] {
  const edition=normalizeName(name);
  const notes=new Set<string>();
  for (const line of passages) {
    for(const sentence of line.split(/(?<=[.!?])\s+/)) {
      const clean=sentence.trim();
      if(clean.length>220 || /[<>@\[\]{}]|https?:|[?;]/i.test(clean))continue;
      const match=/^(?:the )?(.{3,100}?) (?:does not|doesn[’']t) (?:need|require) (.{2,90}?) (?:to|for) (?:charg(?:e|ing)|operat(?:e|ion)|first use|setup)[.!]?$/i.exec(clean);
      if(match && normalizeName(match[1]!)===edition && /\b(?:cable|charger|adapter|batter(?:y|ies)|accessory|dock)\b/i.test(match[2]!))notes.add(clean);
    }
  }
  return [...notes].slice(0,2);
}

// Preserve explicit choices and recommendations verbatim. These clauses can help
// a shopper use something already owned; they never enter the inventory ledger.
export function powerGuidance(names:readonly string[], passages:readonly string[]):string[] {
  const subjects=new Set(names.map(normalizeName));
  const notes=new Map<string,string>();
  for(const passage of passages){
    for(const raw of passage.split(/\n+|(?<=[.!?])\s+/)){
      const line=raw.trim().replace(/^[-*•]\s+/,"").replace(/[.!]+$/,"");
      if(line.length>245 || /[<>{}@\[\]?;]|https?:|\b(?:if|unless|except|other models?|may|might)\b/i.test(line))continue;
      const alternative=/^(?:the )?(.{2,80}?) (?:comes with|includes) (.{2,65}? batter(?:y|ies)) and (?:also works with|can also use) (?:the |an? )?(.{2,65}? (?:rechargeable battery|battery pack|power adapt[eo]r))(?:, with its .{2,45} design)?$/i.exec(line);
      if(alternative && subjects.has(normalizeName(alternative[1]!))){
        const quote=line.replace(/, with its .{2,45} design$/i,"")+".";
        notes.set("option:"+normalizeName(alternative[3]!),quote);
      }
      if(/^for (?:optimal|best) performance,? we (?:suggest|recommend) using (?:an? |the )?[\w -]{0,32}(?:power (?:supply|adapter)|charger) rated (?:for |at )?(?:at least )?\d{1,3}(?:\s*(?:to|[-–])\s*\d{1,3})?\s*(?:W|watts?)$/i.test(line))
        notes.set("recommend:"+line.toLowerCase(),line+".");
    }
  }
  if(passages.some(s=>/(?:^|[.!] )Uses USB bus power\.(?:$| )/.test(s)))
    notes.set("usb-bus","Uses USB bus power.");
  return [...notes.values()].slice(0,3);
}

export function connectionGuidance(passages:readonly string[]):string[] {
  const clauses=passages.flatMap(p=>p.split(/(?<=[.!?])\s+/)).map(l=>l.trim());
  return [...new Set(clauses.filter(l=>/^(?:(?:micro|mini)[ -]?usb|usb[ -][abc]|hdmi|thunderbolt(?: [2345])?) (?:port|connector) for (?:programming(?: and debugging)?|charging(?: and data transfer)?|power(?: and data)?|video output)[.!]?$/i.test(l)))];
}

export function suppliedBatteryNote(notes:readonly string[]):string|undefined {
  for(const note of notes)for(const clause of note.split(/(?<=[.!?])\s+/)){
    const hit=/^(?:supplied|included) battery: ((?:one |1\s*x?\s*)?(?:rechargeable |lithium[- ]ion )?battery(?: pack)?\s+(?=[a-z0-9-]*\d)[a-z0-9][a-z0-9-]{2,32})\.?$/i.exec(clause.trim());
    if(hit)return hit[1]!;
  }
}
