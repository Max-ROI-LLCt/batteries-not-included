import { gtin14 } from "../core/gtin";
import { htmlToText } from "./page";

// These fields all come from the public page. A product identifier carries no purchase decision.
export interface PublisherIdentity {
  name: string; publisher: string; url: string; sha256: string;
  scope: "product" | "variant"; mpn?: string; sku?: string; gtin?: string;
}
type Node = Record<string, unknown>;
const object = (x: unknown): x is Node => !!x && typeof x === "object" && !Array.isArray(x);
const list = (x: unknown): Node[] => (Array.isArray(x) ? x : [x]).filter(object).slice(0,100);
const types = (n: Node, t: string) => [n["@type"]].flat().includes(t);
const literal = (v: unknown, max: number) => typeof v === "string" && v.trim().length <= max ? v.trim() : "";
export const tokens = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\+/g," plus ").replace(/[^a-z0-9]+/g," ").trim().split(/ +/).filter(Boolean);
const compact = (s: string) => tokens(s).join("");
export const identifyingTerms=(name:string,brand:string)=>tokens(name).filter(w=>!tokens(brand).includes(w) && !["by","from","the","a","an"].includes(w));
const editions = /\b(?:plus|pro|mini|max|ultra|lite|deluxe|xl|kit|bundle|pack|starter|classic|extreme|replacement|accessory|cover|shell|refill|v\d+|blue|pink|red|green|black|white)\b/g;
function identifiers(n: Node) {
  const part = (v: unknown) => typeof v==="string" && /^[a-z\d][a-z\d_.-]{1,49}$/i.test(v) ? v : undefined;
  const gtins = [...new Set(["gtin","gtin8","gtin12","gtin13","gtin14"].map(k=>gtin14(n[k])).filter(Boolean))];
  return {mpn:part(n.mpn),sku:part(n.sku),gtin:gtins.length===1 ? gtins[0] : undefined};
}
export function titleMatches(query:string, heading:string, brand:string, model:string|null, fields:Partial<ReturnType<typeof identifiers>>) {
  const codeMatch = !!model && [fields.mpn,fields.sku,fields.gtin].some(v=>v && (v.toUpperCase()===model.toUpperCase() || gtin14(model)===v));
  const words=tokens(heading), requested=identifyingTerms(query,brand);
  if (!requested.length || (model && !codeMatch && !compact(heading).includes(compact(model)))) return false;
  const target=tokens(query+" "+(model??"")).join(" ");
  if ((words.join(" ").match(editions)??[]).some(w=>!target.split(" ").includes(w)) && !codeMatch) return false;
  return requested.every(w=>words.includes(w) || codeMatch && (tokens(model!).includes(w) || fields.gtin && gtin14(w)===fields.gtin || /^(upc|gtin|barcode)$/.test(w)));
}

function graph(html:string) {
  const nodes:Node[]=[];
  for (const m of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    if (nodes.length>=150 || m[1]!.length>300000) continue;
    try { for(const root of list(JSON.parse(m[1]!))) nodes.push(...(root["@graph"] ? list(root["@graph"]) : [root])); } catch { /* malformed metadata is acquisition only */ }
  }
  return nodes;
}
function publicUrl(value:unknown,base:string) {
  if(typeof value!=="string" || !value || value.length>700) return;
  try {const u=new URL(value,base);u.hash="";return u.href;} catch {return;}
}
function label(n:Node) {return htmlToText(literal(n.name,200));}
function pageFields(n:Node) {
  const props=list(n.additionalProperty).flatMap(p=>{
    const k=literal(p.name,90),v=literal(p.value,400);
    return k && v && /\bbatter|power|connection|assembl|charg|in the box|required/i.test(k) ? [k+": "+v] : [];
  });
  return [htmlToText(literal(n.description,20000)),...props].filter(Boolean);
}
export function productMetadata(html:string,url:string,sha256:string,brand:string,query:string,model:string|null) {
  const nodes=graph(html);
  const headings=[...html.matchAll(/<h1\b([^>]*)>([\s\S]{1,500}?)<\/h1>/gi)]
    .filter(x=>!/\bclass=["'][^"']*\bsubtitle\b/i.test(x[1]!)).map(x=>htmlToText(x[2]!));
  const samePage=(n:Node)=>publicUrl(n.url??n["@id"],url)===url;
  const brandOK=(n:Node)=>!n.brand || compact(object(n.brand)?literal(n.brand.name,80):literal(n.brand,80))===compact(brand);
  const products=nodes.filter(n=>types(n,"Product") || types(n,"ProductGroup"));
  const parents=products.filter(n=>brandOK(n) && (samePage(n) || !n.url && !n["@id"] && headings.some(h=>compact(h)===compact(label(n)))));
  const candidates:Array<{node:Node; parent:Node; variant:boolean}>=[];
  for(const parent of parents){
    const related=nodes.filter(n=>types(n,"Product") && typeof parent["@id"]==="string" && list(n.isVariantOf).some(p=>p["@id"]===parent["@id"]));
    const variants=[...new Set([...list(parent.hasVariant),...list(parent.model).filter(n=>types(n,"ProductModel")),...related])];
    for(const ref of variants){
      const v=ref.name ? ref : nodes.find(n=>n["@id"]===ref["@id"]);
      if(v && brandOK(v) && titleMatches(query,label(v),brand,model,identifiers(v))) candidates.push({node:v,parent,variant:true});
    }
    if(titleMatches(query,label(parent),brand,model,identifiers(parent))) candidates.push({node:parent,parent,variant:false});
  }
  // An unqualified product page may publish common facts. Never select a default variant.
  const shared=candidates.filter(x=>!x.variant),specific=candidates.filter(x=>x.variant);
  const selected=shared.length===1 ? shared[0] : specific.length===1 ? specific[0] : undefined;
  if (!selected && (products.length || candidates.length || headings.length!==1 || !titleMatches(query,headings[0]!,brand,model,{}))) return;
  const n=selected?.node, name=n?label(n):headings[0]!;
  const fields:Partial<ReturnType<typeof identifiers>>=n?identifiers(n):{};
  const identity:PublisherIdentity={name,url,sha256,publisher:brand,scope:selected?.variant?"variant":"product",...fields};
  const sections=n?pageFields(n):[];
  // In documentation portals a single exact heading and its article are the publisher's product record.
  const main=html.match(/<article\b[^>]*>([\s\S]{1,240000}?)<\/article>/i)?.[1];
  if (!n && main && !/<h[1-6][^>]*>\s*(?:related|recommended|reviews)/i.test(main)) sections.push(htmlToText(main.replace(/<(script|aside|nav|style)\b[^>]*>[\s\S]*?<\/\1>/gi," ")));
  // An FAQ about another entity or a sibling variant cannot contribute unscoped answers.
  const sole=parents.length===1 && !selected?.variant && parents[0]===n && !types(n!,"ProductGroup");
  if (sole) {
    const box = html.match(/<div\b[^>]*class=["']description(?:\s[^"']*)?["'][^>]*>\s*(?:<div\b[^>]*>\s*)?(<p\b[\s\S]{1,35000}?)<\/div>/i)?.[1];
    if (box && !/<(?:aside|script|nav|form)\b|<h\d\b[^>]*>\s*(?:reviews|related products)/i.test(box))
      sections.push(htmlToText(box.replace(/<\/(?:li|p)>/gi,". ")));
  }
  const setupNotes:string[]=[];
  const packed:string[]=[];
  if (sole) {
    // Some storefronts hydrate one technical specification and carton from named literal fields.
    // Scope both to the same block; reject duplicate blocks, variant options, unrelated widgets
    // and nonliteral strings. Never evaluate page scripts.
    const technical=[...html.matchAll(/\btechSpecs\s*:\s*\{([^<>]{1,22000}?)\bpackageContents\s*:\s*\{\s*row\s*:\s*\[([^\]<>{}]*(?:\{[^{}<>\]]{1,400}\}[^<>{}\]]*){1,30})\]/g)];
    if(technical.length===1){
      const spec=technical[0]![1]!;
      const pairs=new Map<string,Set<string>>();
      for(const m of spec.matchAll(/\{facet:"([^"\\]{2,65})",value:"([^"\\<>]{1,160})"/g)){
        const title=m[1]!.toLowerCase(),values=pairs.get(title)??new Set<string>();values.add(m[2]!);pairs.set(title,values);
      }
      for(const [title,values] of pairs){
        if(values.size!==1)continue;
        const v=[...values][0]!;
        if(/^(?:batter(?:y|ies)(?: details| type| requirements?)?|power supply)$/.test(title))sections.push(title+": "+v);
        if(/^(?:connection type|connectivity)$/.test(title) && /bluetooth|usb|wireless/i.test(v))setupNotes.push("Connection: "+v+".");
      }
      for(const m of technical[0]![2]!.matchAll(/\{[^{}]{0,180}?\bitem:"([^"\\]{1,90})"[^{}]{0,180}\}/g)){
        if(!/optional|sold separately|not included/i.test(m[1]!))packed.push(m[1]!);
      }
    }
  }
  let answers=0;
  for(const faq of nodes.filter(v=>types(v,"FAQPage"))){
    const about=faq.about ?? faq.mainEntityOfPage;
    const explicit=!!n && (typeof about==="string" ? about===n["@id"] || !selected?.variant && about===url : list(about).some(a=>a["@id"] && a["@id"]===n["@id"] || a.name && label(a)===name));
    if (about ? !explicit : !sole) continue;
    for(const question of list(faq.mainEntity)){
      const q=label(question), a=question.acceptedAnswer;
      if(!types(question,"Question") || !object(a) || !types(a,"Answer") || !/batter|power|charg|setup|connect|pair|in the box|required|assembl|install|receiver/i.test(q) || /compar|differ|older|other model|versus|instead/i.test(q)) continue;
      const scope=question.about;
      if(scope && (!object(scope) || !(scope.name===name || scope["@id"] && scope["@id"]===n?.["@id"]))) continue;
      // Explicit edition qualifiers in a question cannot bind to an unqualified parent.
      if ((tokens(q).join(" ").match(editions)??[]).some(w=>!tokens(name).includes(w)) || (q.match(/\b[a-z]{1,5}-?\d{2,6}[a-z]?\b/gi)??[]).some(k=>!compact(name).includes(compact(k)))) continue;
      const answer=htmlToText(literal(a.text,1200));
      const namedCodes=answer.match(/\b[a-z]{1,6}-?\d{2,6}[a-z]?\b/gi)??[];
      if(namedCodes.some(k=>!/^(?:CR|LR)\d+$/i.test(k) && ![name,fields.mpn??"",fields.sku??""].some(s=>compact(s).includes(compact(k))))) continue;
      if(answer && answers<12 && !/\b(?:instead|unlike|whereas|other (?:model|edition))\b/i.test(answer)){
        sections.push(answer);answers++;
        // Preserve the entire publisher answer, including conditional and optional routes.
        if(setupNotes.length<2 && answer.length<=255 && /connect|pair|wireless receiver|first use/i.test(q) &&
           /\b(?:Bluetooth|pair(?:ing)?|USB|connect(?:ion)?|charge)\b/i.test(answer) &&
           !/[@<>]|https?:|\b(?:discount|checkout|up to \d+ (?:devices|separate)|add to cart)\b/i.test(answer)) setupNotes.push(answer);
      }
    }
  }
  return {identity, sections:sections.filter(Boolean), answers,setupNotes,packed};
}

// Accepted only on a bound single product page, where multiple competing cartons are ambiguous.
export function cartonList(html:string):string[] {
  const lists=[...html.matchAll(/<ul\b[^>]*(?:id|class)=["']([^"']{1,150})["'][^>]*>([\s\S]{1,4500}?)<\/ul>/gi)]
    .filter(m=>/\b(?:what-is-included|whats-in-the-box|in-the-box|package-contents)\b/i.test(m[1]!));
  if(lists.length!==1)return [];
  return [...lists[0]![2]!.matchAll(/<li\b[^>]*>([\s\S]{1,500}?)<\/li>/gi)].map(m=>htmlToText(m[1]!)).filter(t=>t.length<=100).slice(0,15);
}
