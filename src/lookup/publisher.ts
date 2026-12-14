import type { ProductQuery, SourceLead } from "./catalog";
import { supportArticles, supportSteps, storePower, supportDirectories } from "./support";
import type { LookupFinding } from "../core/types";
import { gtin14 } from "../core/gtin";
import { manualText } from "./manual";
import { productMetadata, tokens, identifyingTerms, cartonList } from "./metadata";
import { DEFAULT_PAGE_LIMITS, checkPageUrl, fetchDocument, htmlToText } from "./page";
import { readLiteral } from "./facts";
import type { ResearchDocument } from "./lookup";
import { parseExtraction } from "../core/extraction";

// Publisher trust roots only. Paths, part numbers, trade identifiers and facts come from public documents.
import { publisherRoots as roots, publisherLink } from "../core/publisher-link";
function sameOrigin(raw:string,origin:string) {
  const u=checkPageUrl(raw,{});
  return u?.origin===origin && !u.hash ? u.href : undefined;
}
function robotsRules(text:string) {
  const groups:Array<{agents:string[];rules:Array<{allow:boolean;pattern:string}>}>=[];
  let group:typeof groups[number]|undefined;
  let rulesSeen=false;
  for(const line of text.split(/\r?\n/)){
    const m=/^\s*(user-agent|disallow|allow)\s*:\s*([^#]*)/i.exec(line);
    if(!m) continue;
    const key=m[1]!.toLowerCase(),value=m[2]!.trim();
    if(key==="user-agent"){
      if(!group || rulesSeen){group={agents:[],rules:[]};groups.push(group);rulesSeen=false;}
      group.agents.push(value.toLowerCase());
    } else if(group){
      rulesSeen=true;
      if(value.length<=200 && value.startsWith("/")) group.rules.push({allow:key==="allow",pattern:value});
    }
  }
  const named=groups.filter(g=>g.agents.includes("batteriesnotincludedbot"));
  const rules=(named.length?named:groups.filter(g=>g.agents.includes("*"))).flatMap(g=>g.rules);
  return (url:string)=>{
    const u=new URL(url),target=u.pathname+u.search;
    let match=-1,allow=true;
    for(const r of rules){
      const end=r.pattern.endsWith("$"),raw=end?r.pattern.slice(0,-1):r.pattern;
      // Match literal fragments in order. Avoid running remote patterns as regular expressions.
      const pieces=raw.split("*");
      if(!target.startsWith(pieces[0]!) || end && pieces.length===1 && target!==raw) continue;
      let pos=pieces[0]!.length;
      for(const piece of pieces.slice(1)){const next=target.indexOf(piece,pos);if(next<0){pos=-1;break;}pos=next+piece.length;}
      if(pos<0 || end && !raw.endsWith("*") && !target.endsWith(pieces.at(-1)!)) continue;
      if(raw.length>match || raw.length===match && r.allow){match=raw.length;allow=r.allow;}
    }
    return allow;
  };
}
function locations(xml:string,origin:string) {
  if(!/<(?:urlset|sitemapindex)(?:\s|>)/i.test(xml) || /<!DOCTYPE|<!ENTITY/i.test(xml)) return [];
  const urls:string[]=[];
  for(const m of xml.matchAll(/<(?:url|sitemap)>\s*<loc>\s*(?:<!\[CDATA\[)?([^<\]]{1,750})(?:\]\]>)?\s*<\/loc>/gi)){
    const u=sameOrigin(m[1]!.trim().replace(/&amp;/g,"&"),origin);
    if(u)urls.push(u);
    if(urls.length>=12000)break;
  }
  return urls;
}
function rank(url:string,terms:string[],brand:string) {
  const path=new URL(url).pathname;
  if (/^\/(?:[a-z]{2}-[a-z]{2}|[a-z]{2})\//.test(path) && !/^\/(?:en-us|en)\//i.test(path)) return 0;
  if(!/\/(?:products?|shop\/p|hardware|boards|support|manuals?)\//i.test(path))return 0;
  const slug=tokens(path.split("/").filter(Boolean).at(-1)??"").filter(w=>w!==brand);
  const hits=terms.filter(t=>slug.includes(t)).length;
  if(!hits || hits<Math.min(2,terms.length) && hits<terms.length && !terms.some(t=>/\d/.test(t) && slug.includes(t)))return 0;
  return hits*12-slug.filter(t=>!terms.includes(t)).length+(hits===terms.length?8:0);
}
function guides(html:string,base:string,origin:string) {
  const found=new Map<string,number>();
  const anchors=html.replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi," ");
  for(const m of anchors.matchAll(/<a\b[^>]*?\shref=["']([^"'<>]{1,600})["'][^>]*>([\s\S]{0,450}?)<\/a>/gi)){
    const label=htmlToText(m[2]!);
    const shop=/^buy (?:now|direct)$/i.test(label);
    if(!shop && !/\b(?:user manual|manual|instructions?|quick start|getting started|user guide|datasheet)\b/i.test(label))continue;
    try{const u=checkPageUrl(new URL(m[1]!.replace(/&amp;/g,"&"),base).href,{});
      const domain=new URL(origin).hostname.split(".").slice(-2).join(".");
      if(u && (shop ? u.hostname==="store."+domain : u.origin===origin || ["learn","support","docs"].some(prefix=>u.hostname===prefix+"."+domain)) &&
        u.href!==base && !u.search && !u.hash)found.set(u.href,(/\.pdf$/i.test(u.pathname)?3:0)+(/user manual|quick start/i.test(label)?2:0));
    }catch{/* skip unusable links */}
  }
  return [...found].sort((a,b)=>b[1]-a[1]).map(([url])=>url);
}
// A known identity alone never closes research. Absence also needs an explicit source.
function missingOpeningFacts(finding:SourceLead["finding"]) {
  let power=false,tools=false,assembly=false,charge=false,setup=false;
  for(let f=finding; f; f=f.supplement){
    const parsed=parseExtraction(f.extraction);
    if(!parsed.ok)continue;
    const x=parsed.value;
    if(f.absent?.batteries || x.batteries.length && x.batteries.every(b=>b.count!==null && b.included!=="unknown")) power=true;
    if(f.absent?.tools || x.tools.length) tools=true;
    if(f.absent?.assemble || x.assembly==="yes") assembly=true;
    if(f.absent?.charge || x.charge_needed==="yes") charge=true;
    if(f.absent?.setup || x.account_or_app_setup==="yes") setup=true;
  }
  return !(power && tools && assembly && charge && setup);
}
export function publisherDiscovery(f:typeof fetch,now:()=>number) {
  // Save only official public leads keyed by printed identifiers. No query, gift or household state.
  const records=new Map<string,{until:number;url:string|null}>();
  return async(q:ProductQuery):Promise<SourceLead>=>{
    const supplied=publisherLink(q.listingUrl ?? q.publisherUrl ?? "");
    const names=tokens(q.name);
    const brands=Object.keys(roots).filter(word=>names.includes(word));
    const brand=supplied?.brand ?? (brands.length===1 ? brands[0]! : "");
    const origin=Object.hasOwn(roots,brand) ? roots[brand] : undefined;
    if(!origin)return {stage:"no_catalog"};
    const barcode=gtin14(q.model);
    const part=q.model?.toUpperCase();
    const keys=barcode ? ["gtin|"+barcode] : part ? ["mpn|"+part,"sku|"+part] : [];
    const matches=keys.map(key=>records.get(origin+"|"+key)).filter(row=>row && row.until>now());
    const urls=new Set(matches.map(row=>row!.url));
    const known=supplied?.url ?? (urls.size===1 ? [...urls][0] : undefined);
    const started=now();let calls=0, failure:string|undefined;
    let lastStatus:number|undefined;
    let allowed=(url:string)=>!!sameOrigin(url,origin);
    const get=async(url:string,maxBytes:number,xml=false,site=origin,policy=allowed)=>{
      if(!sameOrigin(url,site) || !policy(url) || calls>=9 || now()-started>7300)return;
      const guarded:typeof fetch=async(raw,init)=>{
        const next=String(raw);
        if(!sameOrigin(next,site) || !policy(next) || calls>=9 || now()-started>7300) throw Error("directory limit");
        calls++;
        const response=await f(raw,init);
        lastStatus=response.status;
        return response;
      };
      const d=await fetchDocument(url,{...DEFAULT_PAGE_LIMITS,timeoutMs:Math.min(3000,7500-(now()-started)),maxBytes,
        maxRedirects:2,directory:xml,storefrontJson:url.endsWith(".js")},guarded);
      if(!d.ok){failure=d.reason;return;}
      return d;
    };
    const result=(stage:string,lead:Partial<SourceLead>={}):SourceLead=>({stage,...lead,requests:calls,fetchFailure:failure});
    const robots=await get(origin+"/robots.txt",200000);
    if(!robots && lastStatus!==404 && lastStatus!==410)return result("publisher_directory_unavailable");
    const rules=robots ? new TextDecoder().decode(robots.bytes) : "";
    allowed=robotsRules(rules);
    const candidates:string[]=[];
    if(known)candidates.push(known);
    if(!known){
      const root=[...rules.matchAll(/^\s*Sitemap:\s*(https:\/\/[^\s#]+)/gim)].map(m=>sameOrigin(m[1]!,origin)).find(Boolean)??origin+"/sitemap.xml";
      const top=await get(root,2400000,true);
      if(!top)return result("publisher_directory_unavailable");
      const xml=new TextDecoder().decode(top.bytes);
      let links=locations(xml,origin);
      if (/<sitemapindex[\s>]/i.test(xml)){
        const children=links.filter(url=>/^\/sitemap[_-](?:products?[_\d-]+|\d+)\.xml$/i.test(new URL(url).pathname)).slice(0,3);
        links=[];
        for(const child of children){
          const d=await get(child,3500000,true);
          if(d)links.push(...locations(new TextDecoder().decode(d.bytes),origin));
        }
      }
      const terms=identifyingTerms(q.name,brand);
      const ranked=[...new Set(links)].filter(allowed).map(url=>({url,score:rank(url,terms,brand)})).filter(r=>r.score>0).sort((a,b)=>b.score-a.score);
      candidates.push(...ranked.slice(0,2).map(r=>r.url));
    }
    if(!candidates.length)return result("publisher_directory_no_match");
    for(const nominee of candidates){
      const page=await get(nominee,2600000);
      if(!page || !/html/.test(page.contentType))continue;
      const url=page.finalUrl;
      const html=new TextDecoder().decode(page.bytes);
      let meta=productMetadata(html,url,page.sha256,brand,q.name,q.model);
      let factsUrl=url;
      // Storefront API, derived only from a publisher's canonical product page. It also
      // works when the embedded Product record points to an unrelated or malformed URL.
      const canonical=html.match(/<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"'<>]+)["']/i)?.[1];
      const handle=new URL(url).pathname.match(/\/products\/([a-z0-9-]+)\/?$/)?.[1];
      if(!meta && handle && canonical===url && /cdn\.shopify\.com|cdn\/shopifycloud/i.test(html)){
        const data=await get(url.replace(/\/$/,"")+".js",400000);
        if(data && /json|javascript/.test(data.contentType)) try {
          const product=JSON.parse(new TextDecoder().decode(data.bytes));
          const headings=[...html.matchAll(/<h1\b[^>]*>([\s\S]{1,500}?)<\/h1>/gi)].map(m=>htmlToText(m[1]!));
          if(product.handle===handle && typeof product.title==="string" && headings.includes(product.title) &&
             typeof product.vendor==="string" && product.vendor.toLowerCase()===brand && typeof product.description==="string" && product.description.length<=30000){
            const v=Array.isArray(product.variants) && product.variants.length===1 ? product.variants[0] : undefined;
            const node={"@type":"Product",url,name:product.title,brand,description:product.description,sku:v?.sku,gtin:v?.barcode};
            const wrapped='<script type="application/ld+json">'+JSON.stringify(node).replace(/</g,"\\u003c")+'</script>';
            meta=productMetadata(wrapped,url,data.sha256,brand,q.name,q.model);
            if(meta){factsUrl=data.finalUrl;meta.identity.sha256=page.sha256;}
          }
        } catch { /* an unreadable storefront payload cannot confirm a product */ }
      }
      if(!meta)continue;
      const {identity}=meta;
      for(const kind of ["gtin","mpn","sku"] as const){
        const value=identity[kind];
        if(!value)continue;
        const key=origin+"|"+kind+"|"+value.toUpperCase();
        const old=records.get(key);
        const conflict=old && old.until>now() && old.url!==url;
        if(records.size>=32 && !old)records.delete(records.keys().next().value!);
        records.set(key,{url:conflict?null:url,until:now()+900000});
      }
      const name=identity.name, model=identity.mpn??identity.sku??null;
      const doc:ResearchDocument={url:factsUrl,text:[name,...meta.sections].join(". ").slice(0,95000),editionBound:true,packed:meta.packed};
      let finding=readLiteral({name,model},doc,true);
      if(meta.setupNotes.length){
        const prior=finding?.advice??"";
        const notes=meta.setupNotes.filter(note=>!prior || !note.includes(prior));
        if(notes.length){
          const advice=[...notes,prior].filter(Boolean).reduce((a,b)=>a.length+b.length<355?[a,b].filter(Boolean).join(" "):a,"");
          finding=finding ? {...finding,advice} : {source:"manufacturer",host:new URL(url).hostname,url:factsUrl,canonicalName:name,advice,
            extraction:{identified:true,product_name:name,model_or_identifier_if_visible:model,batteries:[],tools:[],other_items:[],assembly:"unknown",account_or_app_setup:"unknown",charge_needed:"unknown",question_for_user:null,estimated_prep_minutes:null}};
        }
      }
      const carton=cartonList(html);
      if(carton.length && identity.scope==="product"){
        const fromCarton=readLiteral({name,model},{url,text:name,editionBound:true,packed:carton},true);
        if(fromCarton)finding=finding?{...finding,supplement:fromCarton}:fromCarton;
      }
      let document=doc;
      const append=(extra:LookupFinding)=>{
        if(!finding){finding=extra;return;}
        let tail=finding; while(tail.supplement)tail=tail.supplement;
        tail.supplement=extra;
      };
      const note=(advice:string,source:string):LookupFinding=>({source:"manufacturer",host:new URL(source).hostname,url:source,canonicalName:name,advice,
        extraction:{identified:true,product_name:name,model_or_identifier_if_visible:model,batteries:[],tools:[],other_items:[],assembly:"unknown",account_or_app_setup:"unknown",charge_needed:"unknown",question_for_user:null,estimated_prep_minutes:null}});
      const policies=new Map<string,(url:string)=>boolean>([[origin,allowed]]);
      const external=async(target:string,max:number)=>{
        const site=new URL(target).origin;
        let policy=policies.get(site);
        if(!policy){
          lastStatus=undefined;
          const file=await get(site+"/robots.txt",180000,false,site,()=>true);
          if(!file && lastStatus!==404 && lastStatus!==410)return;
          policy=robotsRules(file?new TextDecoder().decode(file.bytes):"");
          policies.set(site,policy);
        }
        return get(target,max,false,site,policy);
      };
      const links=guides(html,url,origin);
      const dir=supportDirectories[brand];
      if(dir && !links.length && missingOpeningFacts(finding)){
        const idx=await external(dir,450000);
        if(idx && /html/.test(idx.contentType)){
          const [guide,...others]=supportArticles(new TextDecoder().decode(idx.bytes),dir,brand,name,[...carton,...(meta.packed??[])]);
          if(guide && !others.length){
            const page=await external(guide.url,500000);
            const advice=page && /html/.test(page.contentType) && supportSteps(new TextDecoder().decode(page.bytes),guide.label);
            if(advice && page)append(note(advice,page.finalUrl));
          }
        }
      }
      if(q.followup)links.sort((a,b)=>Number(new URL(b).hostname.startsWith("store."))-Number(new URL(a).hostname.startsWith("store.")));
      for(const guide of links.slice(0,2)){
        const d=await external(guide,5000000);
        if(!d)continue;
        if(new URL(guide).hostname.startsWith("store.")){
          const advice=/html/.test(d.contentType) && storePower(new TextDecoder().decode(d.bytes),brand,name);
          if(advice)append(note(advice,d.finalUrl));
          continue;
        }
        const pdf=d.contentType==="application/pdf";
        if(!pdf && !/html/.test(d.contentType))continue;
        let raw:string;
        try {raw=pdf?await manualText(d.bytes,started+7500):new TextDecoder().decode(d.bytes);} catch {continue;}
        const cover=pdf?raw.slice(0,900):htmlToText(raw.match(/<h1\b[^>]*>([\s\S]{1,600}?)<\/h1>/i)?.[1]??"");
        const target=tokens(name).join(" "),printed=tokens(cover).join(" ");
        if(!(" "+printed+" ").includes(" "+target+" ") || /\b(?:plus|pro|mini|max|lite|bundle|kit)\b/.test(printed.slice(printed.indexOf(target)+target.length).trim().split(" ")[0]??"") ||
          identity.scope==="variant" && (!model || !tokens(cover).includes(model.toLowerCase())))continue;
        const main=pdf ? raw : raw.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1];
        if(!main)continue;
        const acquired={url:d.finalUrl,text:pdf?main:htmlToText(main.replace(/<(script|nav|aside|footer)\b[^>]*>[\s\S]*?<\/\1>/gi," ")),pdf,editionBound:true};
        const extra=readLiteral({name,model},acquired,true);
        if(extra){
          if(pdf){extra.document=true;extra.manualSha256=d.sha256;}
          append(extra);
          document=acquired;
        }
        else if(document===doc)document=acquired;
        if(!missingOpeningFacts(finding))break;
      }
      return result(supplied?"publisher_link_revalidated":known?"publisher_identifier_revalidated":document!==doc?"publisher_manual":meta.answers?"publisher_faq":"publisher_product",
        {identity,name,model:model??undefined,finding,document,remaining:missingOpeningFacts(finding)});
    }
    return result("publisher_edition_unverified");
  };
}
