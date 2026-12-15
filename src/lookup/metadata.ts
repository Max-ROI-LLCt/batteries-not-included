import { firstUseFirmware } from "../core/item-evidence";
import { editionAccessoryAdvice } from "../core/accessory";
import { specificationRows } from "./specifications";
import { storefrontDetails } from "./storefront-details";
import { gtin14 } from "../core/gtin";
import { htmlToText } from "./page";

// These fields all come from the public page. A product identifier carries no purchase decision.
export interface PublisherIdentity {
  exactCommercialRecord?:boolean; openingStatements?:string[]; appearance?:string;contentsDiagram?:string;marketNote?:string; name: string; publisher: string; url: string; sha256: string;
  scope: "product" | "variant"; mpn?: string; sku?: string; gtin?: string;
}
type Node = Record<string, unknown>;
const object = (x: unknown): x is Node => !!x && typeof x === "object" && !Array.isArray(x);
const list = (x: unknown): Node[] => (Array.isArray(x) ? x : [x]).filter(object).slice(0,100);
const types = (n: Node, t: string) => [n["@type"]].flat().includes(t);
const literal = (v: unknown, max: number) => typeof v === "string" && v.trim().length <= max ? v.trim() : "";
// Remove typographic marks before NFKC expands ™ into the letters TM of a different model.
export const tokens = (s: string) => s.replace(/[™℠®]/gu, "").normalize("NFKC").toLowerCase().replace(/\+/g," plus ").replace(/[^a-z0-9]+/g," ").trim().split(/ +/).filter(Boolean);
const compact = (s: string) => tokens(s).join("");
export const identifyingTerms=(name:string,brand:string)=>tokens(name).filter(w=>!tokens(brand).includes(w) && !["by","from","the","a","an","and"].includes(w));
export const categoryTerm=(word:string)=>/^(?:keyboard|piano|guitar|instrument|toy|game|mouse|camera|robot|speaker)$/.test(word);
const editions = /\b(?:plus|pro|mini|max|ultra|lite|deluxe|xl|kit|bundle|pack|starter|classic|extreme|replacement|accessory|cover|shell|refill|v\d+|blue|pink|red|green|black|white)\b/g;
function identifiers(n: Node) {
  const part = (v: unknown) => typeof v==="string" && /^[a-z\d][a-z\d_.-]{1,49}$/i.test(v) ? v : undefined;
  const gtins = [...new Set(["gtin","gtin8","gtin12","gtin13","gtin14"].map(k=>gtin14(n[k])).filter(Boolean))];
  return {mpn:part(n.mpn),sku:part(n.sku),gtin:gtins.length===1 ? gtins[0] : undefined};
}
// A separately sold guide is a different product, even when its title includes
// the exact hardware name. Manuals may still be acquired as evidence for hardware.
export function separatePublication(title: string, requested: readonly string[]) {
  const words = tokens(title).join(" ");
  if (/\b(?:with|includes?|including) (?:a |an |the )?(?:user |educator |teacher |activity )?(?:guide|manual|workbook)\b/.test(words)) return false;
  const kind = /\b(guide|workbook|manual|curriculum|lesson plans?)\s*$/.exec(words)?.[1];
  return !!kind && !requested.join(" ").includes(kind);
}
export function titleMatches(query:string, heading:string, brand:string, model:string|null, fields:Partial<ReturnType<typeof identifiers>>,description="",classification="") {
  const codeMatch = !!model && [fields.mpn,fields.sku,fields.gtin].some(v=>v && (v.toUpperCase()===model.toUpperCase() || gtin14(model)===v));
  const words=tokens(heading), requested=identifyingTerms(query,brand);
  if ((!codeMatch && separatePublication(heading, requested)) || !requested.length || (model && !codeMatch && !compact(heading).includes(compact(model)))) return false;
  const target=tokens(query+" "+(model??"")).join(" ");
  if ((words.join(" ").match(editions)??[]).some(w=>!target.split(" ").includes(w)) && !codeMatch) return false;
  const described=new Set(tokens(description));
  const categories=new Set(tokens(classification));
  const exactName=words.filter(w=>!tokens(brand).includes(w)).every(w=>requested.includes(w)) && words.some(w=>w.length>=4 && !categoryTerm(w));
  return requested.every(w=>words.includes(w) || exactName && (categoryTerm(w) && described.has(w) || categories.has(w) && described.has(w) && !/\d/.test(w) && !(w.match(editions)??[]).length) ||
    codeMatch && (tokens(model!).includes(w) || fields.gtin && gtin14(w)===fields.gtin || /^(upc|gtin|barcode)$/.test(w)));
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
// Keep first-use quotes on publisher pages whose headings and prose both identify
// the same edition. An adjacent product, a conditional instruction or a visibly
// optional configuration cannot supply the selected product's operating steps.
function openingInstructions(html: string, identifiers: string[]): string[] {
  const exact = new Set(identifiers.map(compact).filter(Boolean));
  const content = html.replace(/<(script|style|aside|nav|footer|form|template|blockquote)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, "");
  const found = new Set<string>();
  for (const leaf of content.matchAll(/<(p|div)\b[^>]*>([^<>]{35,1800})<\/\1>/gi)) {
    const body = htmlToText(leaf[2]!);
    const subject = /^(?:the )?(.{2,90}?) (?:is|works)\b/i.exec(body)?.[1];
    if (!subject || !exact.has(compact(subject))) continue;
    const sentences = body.split(/(?<=[.!?])\s+/);
    for (const line of sentences) {
      if (/\b(?:if|unless|separately|optional|only|instead|never|not|other|accessory|replacement)\b/i.test(line)) break;
      // After the introductory sentence, keep only an instruction or a clause
      // referring back to the device. A sentence naming another subject is out.
      if (line !== sentences[0] && !/^(?:it (?:contains|has)|(?:simply )?(?:connect|plug) )/i.test(line)) break;
      const quote = /\b((?:simply )?connect it to (?:a|your|the) [a-z0-9 -]{2,45} with (?:a|an|the) [a-z0-9 -]{1,45} cable to get started|plug the [a-z0-9 -]{2,42} receiver into your (?:computer|laptop)(?: or (?:computer|laptop))?)[.!]$/i.exec(line);
      if (quote && (line === sentences[0] || /^(?:(?:simply )?connect|plug) /i.test(line) || /;\s*(?:simply )?connect it/i.test(line))) found.add(quote[1]! + ".");
    }
  }
  return found.size === 1 ? [...found] : [];
}

export function productMetadata(html:string,url:string,sha256:string,brand:string,query:string,model:string|null) {
  const nodes=graph(html);
  const headings=[...html.matchAll(/<h1\b([^>]*)>([\s\S]{1,500}?)<\/h1>/gi)]
    .filter(x=>!/\bclass=["'][^"']*\bsubtitle\b/i.test(x[1]!)).map(x=>htmlToText(x[2]!));
  const samePage=(n:Node)=>publicUrl(n.url??n["@id"],url)===url;
  const brandOK=(n:Node)=>{
    if(!n.brand)return true;
    if(typeof n.brand==="string")return compact(n.brand)===compact(brand);
    const refs=list(n.brand);
    return refs.length===1 && [refs[0],...nodes.filter(entry=>entry["@id"] && entry["@id"]===refs[0]?.["@id"] && (types(entry,"Brand") || types(entry,"Organization")))]
      .some(entry=>[entry?.name,entry?.alternateName].some(value=>compact(literal(value,100))===compact(brand)));
  };
  const products=nodes.filter(n=>types(n,"Product") || types(n,"ProductGroup"));
  const parents=products.filter(n=>brandOK(n) && (samePage(n) || !n.url && !n["@id"] && headings.some(h=>compact(h)===compact(label(n)))));
  // Some stores use an internal catalog ID as MPN. A separately printed SKU can
  // identify a manual only when both the bound Product description and a visible
  // specification field agree. Retain both identifier namespaces.
  const single=parents.length===1?parents[0]:undefined;
  if(single && types(single,"Product") && !single.sku && !single.hasVariant && !single.model && !single.isVariantOf &&
      !nodes.some(n=>n.isVariantOf) && !types(single,"ProductGroup") && !Array.isArray(single.offers)){
    const description=literal(single.description,30000);
    const printed=[...new Set([...description.matchAll(/\bSKU\s*:\s*([a-z0-9_.-]{2,32})\b/gi)].map(m=>m[1]!))];
    if(printed.length===1){
      const field=/<(?:p|dt|th)\b[^>]*>\s*SKU\s*:?\s*<\/(?:p|dt|th)>\s*<(?:p|dd|td)\b[^>]*>\s*([a-z0-9_.-]{2,32})\s*<\/(?:p|dd|td)>/gi;
      const visible=new Set([...html.replace(/<(script|template|style)\b[^>]*>[\s\S]*?<\/\1>/gi," ").matchAll(field)].map(m=>m[1]!.toLowerCase()));
      if(visible.size===1 && visible.has(printed[0]!.toLowerCase()))single.sku=printed[0];
    }
  }
  const candidates:Array<{node:Node; parent:Node; variant:boolean}>=[];
  for(const parent of parents){
    const related=nodes.filter(n=>types(n,"Product") && typeof parent["@id"]==="string" && list(n.isVariantOf).some(p=>p["@id"]===parent["@id"]));
    const variants=[...new Set([...list(parent.hasVariant),...list(parent.model).filter(n=>types(n,"ProductModel")),...related])];
    for(const ref of variants){
      const v=ref.name ? ref : nodes.find(n=>n["@id"]===ref["@id"]);
      if(v && brandOK(v) && titleMatches(query,label(v),brand,model,identifiers(v))) candidates.push({node:v,parent,variant:true});
    }
    const pageTitle=htmlToText(html.match(/<title\b[^>]*>([\s\S]{1,350}?)<\/title>/i)?.[1]??"").split("|").map(s=>s.trim());
    const category=pageTitle.length>=3 && compact(pageTitle[0]!)===compact(label(parent)) ? pageTitle[1] : "";
    if(titleMatches(query,label(parent),brand,model,identifiers(parent),literal(parent.description,20000),category)) candidates.push({node:parent,parent,variant:false});
  }
  // An unqualified product page may publish common facts. Never select a default variant.
  const shared=candidates.filter(x=>!x.variant),specific=candidates.filter(x=>x.variant);
  // A single explicitly listed edition may use a generic group page and a
  // variant SKU. Allow visible component specs only for the requested SKU.
  const singleton=specific.length===1 && parents.length===1 && types(parents[0]!,"ProductGroup") &&
    [parents[0]!.hasVariant].flat().length===1 && !nodes.some(n=>n.isVariantOf) &&
    [specific[0]!.node.sku,specific[0]!.node.mpn].some(id=>typeof id==="string" && /\d/.test(id) &&
      (model?.toLowerCase()===id.toLowerCase() || tokens(query).join(" ")===tokens(brand+" "+id).join(" ")));
  const selected=singleton ? specific[0] : shared.length===1 ? shared[0] : specific.length===1 ? specific[0] : undefined;
  if (!selected && (products.length || candidates.length || headings.length!==1 || !titleMatches(query,headings[0]!,brand,model,{}))) return;
  const n=selected?.node, name=n?label(n):headings[0]!;
  const fields:Partial<ReturnType<typeof identifiers>>=n?identifiers(n):{};
  const identity:PublisherIdentity={name,url,sha256,publisher:brand,scope:selected?.variant?"variant":"product",...fields};
  if(n && selected && types(n,"Product") && samePage(n) && n.brand && brandOK(n) && compact(name)===compact(query) &&
      !n.hasVariant && !n.isVariantOf && !selected.variant) {
    identity.exactCommercialRecord=true;
    const clean=html.replace(/<(script|template|style|aside|nav|footer|blockquote|form)\b[^>]*>[\s\S]*?<\/\1>/gi," ");
    const passages=[...clean.matchAll(/<p\b[^>]*>([^<>]{12,550})<\/p>/gi)].map(p=>htmlToText(p[1]!));
    identity.openingStatements=editionAccessoryAdvice(name,passages);
  }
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
  if ((sole || !n) && headings.length === 1 && compact(headings[0]!) === compact(name)) {
    // A heading-only record can still have a first-party specification directly
    // underneath it. Keep the complete paragraph and stop at any new subject.
    if (!n && !main) {
      const lead=/<main\b[^>]*>\s*<h1\b[^>]*>[^<>]{1,200}<\/h1>\s*<p\b[^>]*>([^<>]{8,500})<\/p>/i.exec(html);
      if (lead) {
        const sentence=htmlToText(lead[1]!);
        if (/^(?:requires?|uses?|includes?|supplied with|for first use,?)\s/i.test(sentence) &&
            !/\b(?:other|except|whereas|compare|model|edition|variant|optional)\b/i.test(sentence) &&
            !/[.!?]\s+\S/.test(sentence)) sections.push(sentence);
      }
    }
    // Keep the publisher's whole short plug-and-play explanation with its subject
    // and destination. This is operating advice, never an inferred battery absence.
    const clean=html.replace(/<(script|style|aside|nav|footer|blockquote|template|form)\b[^>]*>[\s\S]*?<\/\1>/gi," ").replace(/<!--[\s\S]*?-->/g,"");
    // A named contents clause can occur inside an accordion that is absent
    // from JSON-LD. Bind the actual subject before reading any adjacent item.
    const subjectNames=[name,headings[0]!].map(n=>tokens(n).join(" "));
    const article=clean.split(/<h[1-6]\b[^>]*>\s*(?:related products|customer reviews|you may also like|compare models)/i)[0]!;
    for (const leaf of article.matchAll(/<(?:li|p|dd)\b[^>]*>([^<>]{12,400})<\/(?:li|p|dd)>/gi)) {
      const clause=htmlToText(leaf[1]!).split(/[:;]/).map(v=>v.trim()).find(line=>{
        const subject=/^(?:the )?(.{2,90}?) (?:comes with|includes) /i.exec(line)?.[1];
        return subject && subjectNames.includes(tokens(subject).join(" ")) && /\bbatter(?:y|ies)\b/i.test(line);
      });
      if(clause && !sections.includes(clause)) sections.push(clause);
    }
    const updateNotes = new Set<string>();
    for(const m of article.matchAll(/<p\b[^>]*>([\s\S]{1,1600}?)<\/p>/gi)){
      if(/<(?:p|div|section)\b/i.test(m[1]!))continue;
      const note=firstUseFirmware(htmlToText(m[1]!));
      if(note)updateNotes.add(note);
    }
    if(updateNotes.size===1)sections.push([...updateNotes][0]!);
    const plug=new Set<string>();
    for(const h of clean.matchAll(/<h([2-4])\b[^>]*>\s*(?:easy )?plug(?:[ -]and[ -]|\s*(?:&amp;|&)\s*)play(?: simplicity)?\s*<\/h\1>((?:\s*<div\b[^>]{0,450}>){1,3}[^<>]{30,500})/gi)){
      const body=htmlToText(h[2]!);
      const m=/^The (keyboard|mouse|controller|speaker) works right out of the box\. (?:Just )?plug (?:it )?into the USB port,[^.!?]{2,45}[.!](?: No downloads, no setup[^.!?]{0,40}[.!])?$/i.exec(body);
      if(m && tokens(name).includes(m[1]!.toLowerCase()))plug.add(body);
    }
    if(plug.size===1){const quote=[...plug][0]!;sections.push(quote);setupNotes.push(quote);}
    const steps = openingInstructions(html, [name, fields.mpn ?? "", fields.sku ?? ""]);
    sections.push(...steps);
    setupNotes.push(...steps);
  }
  if(sole || selected?.variant){
    const ids=[fields.mpn,fields.sku,fields.gtin].filter((id):id is string=>!!id);
    for(const [field,value] of specificationRows(html,ids)){
      if(/^(?:n\/?a|unknown|tbd|[-–—])$/i.test(value))continue;
      const line=field+": "+value;
      sections.push(line);
      if(/^(?:additional (?:materials|items) required|power supply|power source|tools? required|included accessories)$/.test(field) && setupNotes.length<3)setupNotes.push(line+".");
    }
  }
  const packed:string[]=[];
  if(sole && fields.sku){
    const details=storefrontDetails(html,name,fields.sku);
    if(details){
      sections.push(...details.features);
      if(details.carton){packed.push(details.carton);setupNotes.push("In the box: "+details.carton+".");}
    }
  }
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
  return {identity,componentSectionBound:sole && !n?.hasVariant && !n?.isVariantOf && !nodes.some(item=>item.isVariantOf) || singleton, sections:sections.filter(Boolean), answers,setupNotes,packed};
}

// Accepted only on a bound single product page, where multiple competing cartons are ambiguous.
export function cartonList(html:string):string[] {
  const lists=[...html.matchAll(/<ul\b[^>]*(?:id|class)=["']([^"']{1,150})["'][^>]*>([\s\S]{1,4500}?)<\/ul>/gi)]
    .filter(m=>/\b(?:what-is-included|whats-in-the-box|in-the-box|package-contents)\b/i.test(m[1]!));
  if(lists.length!==1)return [];
  return [...lists[0]![2]!.matchAll(/<li\b[^>]*>([\s\S]{1,500}?)<\/li>/gi)].map(m=>htmlToText(m[1]!)).filter(t=>t.length<=100).slice(0,15);
}
