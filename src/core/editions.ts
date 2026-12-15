import { safePageUrl } from "./text";

export interface EditionOption { name:string; model:string; url:string; detail?:string; picture?:string; released?:string; source?:string; guide?:string }
export interface EditionQuestion { options:EditionOption[]; common?:string; question?:string; examples?:string[] }

const stop = new Set(["a","an","the","and","one","it","its","is","that","this","with","has","my","mine","i","think","looks","like","s","version","model","please"]);
export const editionWords=(text:string)=>text.toLowerCase().replace(/['’]/g,"").replace(/[^a-z0-9]+/g," ").trim().split(" ").filter(w=>!stop.has(w));

export function editionQuestion(options:EditionOption[], common?:string, question?:string, examples?:string[]):EditionQuestion|undefined {
  if(options.length===0 || options.length===1 && !options[0]?.picture || options.length>8 || new Set(options.map(o=>o.model)).size!==options.length)return;
  if(!options.every(o=>typeof o.name==="string" && o.name.length>2 && o.name.length<=150 &&
    /^[a-z0-9-]{3,25}$/i.test(o.model) && !!safePageUrl(o.url) && (!o.released || /^(?:19|20)\d{2}$/.test(o.released)) && (!o.source || safePageUrl(o.source)?.host===safePageUrl(o.url)?.host) && (!o.guide || safePageUrl(o.guide)?.host===safePageUrl(o.url)?.host && /\.pdf$/i.test(o.guide)) && (!o.detail || o.detail.length<=90) && (!o.picture || safePageUrl(o.picture)?.host===safePageUrl(o.url)?.host)))return;
  return {options,...(Array.isArray(examples) && examples.length===2 && new Set(examples).size===2 && examples.every(m=>options.some(o=>o.model===m))?{examples}:{}),...(question && question.length<=220 ? {question} : {}),...(common && common.length<=260 ? {common} : {})};
}

export function describeEditions(q:EditionQuestion, all=false) {
  const prompt=q.question ?? (q.options.length===1 ? "Does yours look like this edition?" : "Which sounds like yours?");
  const rows=q.options.map((o,i)=>{
    const label=q.question && o.detail ? o.detail : o.name;
    const detail=o.detail && o.detail!==label ? " — "+o.detail : "";
    return (i+1)+". "+label+" ("+[o.model,o.released].filter(Boolean).join(", ")+")"+detail+
      (o.picture && (!q.question || !o.detail)?"\n"+o.picture:"");
  });
  const compact=!all && !!q.question && q.options.length>3;
  const illustrated=q.options.map((o,i)=>({option:o,line:rows[i]!}));
  const examples=(q.examples ? illustrated.filter(r=>q.examples!.includes(r.option.model)) : illustrated.filter(r=>r.option.detail)).slice(0,2);
  const shown=compact && examples.length ? examples.map(e=>e.line) : rows;
  const other=shown.length<rows.length ? "There are "+(rows.length-shown.length)+" other editions. You can also ask to see them all." : "";
  const cited=compact && examples.length ? examples.map(e=>e.option) : q.options;
  const links=q.common || q.question ? [...new Set(cited.flatMap(o=>[o.source??o.url,...(q.common && o.guide ? [o.guide] : [])]))] : [];
  return [q.common,prompt,...shown,other,q.options.length===1 ? "You can say yes or tell me how it differs." :
    "Tell me a feature you recognize, or pick a number.",...links].filter(Boolean).join("\n");
}

export function chooseEdition(q:EditionQuestion, text:string):EditionOption|undefined {
  const t=text.toLowerCase().replace(/[’‘]/g,"'").trim()
    .replace(/^(?:i (?:don't have|do not have|lost|threw away)|no|without) (?:the |a |any )?(?:box|packaging)\s*(?:[.,!]|but\b)\s*(?:but\s+)?/,"")
    .replace(/[.!]+$/,"");
  if (/\b(?:neither|no|not|without|isnt|isn't|doesn't|doesnt|didn't|didnt|can't|cannot|don't|dont|unsure|maybe|either|or)\b|\?/.test(t))return;
  if(q.options.length===1 && /^(?:yes|that(?:’s|'s| is) (?:it|mine)|that one)$/.test(t))return q.options[0];
  const ordinal=t.match(/^(?:(?:it(?:'s| is)|i have|mine is) )?(?:the |option |number )?(first|second|third|fourth|fifth|sixth|seventh|eighth|[1-8])(?: one)?$/);
  if(ordinal){const n=Number(ordinal[1]) || ["first","second","third","fourth","fifth","sixth","seventh","eighth"].indexOf(ordinal[1]!)+1;return q.options[n-1];}
  const code=q.options.find(o=>o.model.toLowerCase()===t);
  if(code)return code;
  const year=t.match(/^(?:(?:the |it was )?(?:released (?:in )?)?)((?:19|20)\d{2})(?: (?:edition|version|release))?$/)?.[1];
  if(year){const matches=q.options.filter(o=>o.released===year);return matches.length===1?matches[0]:undefined;}
  if(/\b(?:bought|purchased|born|gifted|maybe|without|except|wasn[’']t)\b/.test(t))return;
  const normalized=(s:string)=>editionWords(s.replace(/\b(?:two|three|four|five|six|seven|eight|nine)\b/gi,w=>String(["two","three","four","five","six","seven","eight","nine"].indexOf(w.toLowerCase())+2))
    .replace(/\b(?:belly|stomach)\b/gi,"tummy").replace(/\bfeet\b/gi,"foot")).map(w=>w.replace(/s$/,""));
  const tokens=normalized(t);
  const includes=(a:string[],b:string)=>a.includes(b) || b.length>3 && a.includes(b.replace(/s$/,"")) || a.includes(b+"s");
  const subsets=q.options.map(o=>normalized(o.name+" "+o.model+" "+(o.detail??"")));
  const identified=q.options.filter((o,i)=>o.model.toLowerCase()===t || tokens.some(word=>includes(subsets[i]!,word) &&
    subsets.every((other,j)=>j===i || !includes(other,word))));
  if(identified.length!==1)return;
  const match=identified[0]!;
  if(q.question){
    // A single body part, number, or common feature is weak evidence. Match a
    // combination of visible details or an explicit edition reference.
    const informative=normalized(match.detail??"").filter(w=>!["on","of","touch","button","light","up"].includes(w));
    const hits=[...new Set(tokens.filter(w=>informative.includes(w)))];
    if(hits.length<2 && !tokens.includes(match.model.toLowerCase()))return;
  }
  return match;
}


/** Explain why a physical clue still leaves several editions, keeping unknown variants open. */
export function overlappingEditions(q:EditionQuestion, text:string):string|undefined {
  if(!q.question || /\b(?:neither|maybe|not|without|unsure)\b|\?/i.test(text))return;
  const visible=(s:string)=>new Set((s.toLowerCase().match(/\b(?:hands?|feet|foot|ears?|hearts?|nose|tummy|belly|buttons?|keys?|switch(?:es)?|dials?|handles?|tail|wheels?)\b/g)??[])
    .map(w=>w==="feet"?"foot":w==="belly"?"tummy":w.replace(/s$/,"")));
  const clues=visible(text);
  if(!clues.size)return;
  const matches=q.options.filter(o=>[...clues].every(w=>visible(o.detail??"").has(w)));
  if(matches.length<2)return;
  const features=matches.filter(o=>o.detail).slice(0,3).map(o=>o.detail+(o.released?" ("+o.released+" release)":""));
  return ["That detail appears on several editions. "+(q.common??"I haven’t settled which supplies yours needs."),
    "Do you recognize another difference? The maker describes "+features.join(", or ")+". A photo of the toy or a shop link can also narrow it down."].join("\n");
}
