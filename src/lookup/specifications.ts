// Use table structure and an identifier printed in the same group. Facts about a
// sibling product or a nearby promotional card must never complete this edition.
import { htmlToText } from "./page";

type Row=[string,string];
const field=/^(?:batter(?:y|ies) (?:required|included|type)|tools? required|assembly required|charging required|app setup required|additional (?:items|materials) required|included accessories|power supply|power source)$/i;
const identifier=/^(?:sku|mpn|manufacturer part number|model(?: number)?|item number)$/i;

export function specificationRows(html:string,ids:readonly string[]):Row[] {
  if(!ids.length)return [];
  const clean=html.replace(/<(script|style|aside|footer|nav|form|template)\b[^>]*>[\s\S]*?<\/\1>/gi," ");
  const groups:Row[][]=[];
  function rows(fragment:string,pattern:RegExp,adjacent:boolean){
    let group:Row[]=[];let end=-1;
    for(const m of fragment.matchAll(pattern)){
      if(adjacent && end>=0 && fragment.slice(end,m.index).trim()){groups.push(group);group=[];}
      const label=htmlToText(m[1]!).replace(/:$/,"").trim(),value=htmlToText(m[2]!).trim();
      if(value && value.length<=180)group.push([label,value]);
      end=m.index!+m[0].length;
    }
    if(group.length)groups.push(group);
  }
  for(const t of clean.matchAll(/<table\b[^>]*>([\s\S]{1,35000}?)<\/table>/gi)){
    rows(t[1]!,/<tr\b[^>]*>\s*<t[hd]\b[^>]*>([^<>]{1,90})<\/t[hd]>\s*<td\b[^>]*>([^<>]{1,220})<\/td>\s*<\/tr>/gi,false);
  }
  for(const d of clean.matchAll(/<dl\b[^>]*>([\s\S]{1,20000}?)<\/dl>/gi)){
    rows(d[1]!,/<dt\b[^>]*>([^<>]{1,90})<\/dt>\s*<dd\b[^>]*>([^<>]{1,220})<\/dd>/gi,false);
  }
  rows(clean,/<div\b[^>]*>\s*<p\b[^>]*>\s*([^<>]{1,90}?)\s*<\/p>\s*<p\b[^>]*>\s*([^<>]{1,220}?)\s*<\/p>\s*<\/div>/gi,true);
  const values=new Map<string,Set<string>>();
  const exact=new Set(ids.map(id=>id.toLowerCase()));
  for(const group of groups){
    const codes=group.filter(([k])=>identifier.test(k));
    if(!codes.length || !codes.every(([,v])=>exact.has(v.toLowerCase())))continue;
    for(const [key,v] of group){
      if(!field.test(key) || /https?:|[@<>]/.test(v))continue;
      const label=key.toLowerCase();
      const seen=values.get(label)??new Set<string>();seen.add(v);values.set(label,seen);
    }
  }
  return [...values].filter(([,v])=>v.size===1).map(([k,v])=>[k,[...v][0]!]);
}

// Linked retail page, exact heading, one product article and a two-column
// technical table. Rows retain operating alternatives without implying carton contents.
export function linkedPowerSpec(html: string, brand: string, name: string): string | undefined {
  const clean = html.replace(/<(script|style|aside|nav|footer|form|template)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const article = [...clean.matchAll(/<article\b[^>]*>([\s\S]{1,350000}?)<\/article>/gi)]
    .filter(match => /<h1\b/i.test(match[1]!) && !/<article\b/i.test(match[1]!));
  if (article.length !== 1) return;
  const part = article[0]![1]!;
  const headings = [...part.matchAll(/<h1\b[^>]*>([\s\S]{1,300}?)<\/h1>/gi)];
  const norm = (x: string) => x.toLowerCase().replace(/®|™/g, "").replace(/\s+/g, " ").trim();
  if (headings.length !== 1 || ![norm(name), norm(brand+" "+name)].includes(norm(htmlToText(headings[0]![1]!)))) return;
  const values = new Set<string>();
  for (const block of part.matchAll(/<h([2-5])\b[^>]*>\s*(?:tech(?:nical)? spec(?:ification)?s|specifications)\s*<\/h\1>([\s\S]{1,45000}?)(?=<h[1-5]\b|$)/gi)) {
    for (const table of block[2]!.matchAll(/<table\b[^>]*>([\s\S]{1,20000}?)<\/table>/gi)) {
      const rows = [...table[1]!.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(r =>
        [...r[1]!.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => htmlToText(c[1]!)));
      if (!rows.length || rows.some(r => r.length !== 2 || /^(?:model|variant|edition|product|sku|mpn)(?: name| number)?$/i.test(r[0]!))) continue;
      for (const [label,value] of rows) {
        if (/^(?:power|power source|power supply)$/i.test(label!) && value && value.length <= 155 &&
            !/https?:|[@<>]|\b(?:if|optional|replacement|recommended)\b/i.test(value)) values.add(value);
      }
    }
  }
  return values.size === 1 ? "Power: " + [...values][0] + "." : undefined;
}
