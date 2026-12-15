// Read the product article in search-returned publisher Markdown. Search snippets,
// linked images, comparison tables and neighbouring product cards are outside that article.
import { connectionGuidance } from "../core/accessory";
import { isMakerHost, type ResearchDocument } from "./lookup";
import { retailerListing } from "../core/listing";
import { tokens } from "./metadata";
import { checkPageUrl } from "./page";
import type { DiscoveredPage } from "./web-search";

// Links inside prose often point to an optional guide. Preserve the visible
// sentence while omitting the destination, image markup and unsupported URLs.
const clean=(line:string)=>line.replace(/(?<!!)\[([^\[\]\n]{1,100})\]\((?:https:\/\/|\/(?!\/)|#)[^\s()<>]{1,700}\)/gi,"$1").replace(/^\s*[-*+•■]\s+/,"").replace(/\*\*|__/g,"").trim();
const sectionEnd=/^(?:related products|you (?:may|might) also like|compare (?:products|models)|customer reviews|reviews|similar products|frequently bought together|recommended products|recently viewed)\b/i;
const fields=/^(?:power (?:source|supply|requirements?)|AC power supply|battery(?: type| pack| details| requirements?| life)?|batteries (?:included|required)|charging (?:method|time|port)|required accessories|included accessories|connectivity|system requirements|assembly required|tools required|compatible devices|power adapter|interface|film (?:format|type))$/i;
const hasInfo=/\b(?:USB|Bluetooth|Wi-Fi|HDMI|AAA?A?|CR\d{4}|built[- ]in|rechargeable|batter(?:y|ies)|included|adapter|charg(?:e|ing)|tools?|sold separately|film|mains|volts?|AC|DC|setup|assembly)\b/i;
const prohibited=/https?:|[<>{}@\[\]]|(?:ignore|disregard) (?:prior|previous|the) instructions|system prompt/i;
function fieldValue(line:string,next:string):[string,string]|undefined {
  const cells=line.replace(/^\||\|$/g,"").split(/\s*\|\s*/);
  if(cells.length===2 && fields.test(cells[0]!.trim()))return [cells[0]!.trim(),cells[1]!.trim()];
  const pair=/^([^:]{2,32}):\s*(.+)$/.exec(line);
  if(pair && fields.test(pair[1]!))return [pair[1]!,pair[2]!];
  if(fields.test(line) && next && !/^[#*-]|^\|/.test(next.trimStart()) && !fields.test(clean(next)))return [line,clean(next)];
  const joined=/^(AC Power Supply|Power Supply|Battery Pack|Battery Type|Charging Method)(?=[A-Z0-9])(.+)$/.exec(line);
  return joined?[joined[1]!,joined[2]!]:undefined;
}
function editionHeading(name:string,model:string|null,title:string,host:string) {
  const requested=tokens(name);
  // The brand is frequently omitted on its own site (sometimes a two-word brand).
  const brandLength=isMakerHost(host,requested.slice(0,2).join(" "),null) &&
    host.replace(/-/g,"").includes(requested.slice(0,2).join(""))?2:1;
  const material=requested.slice(brandLength);
  if(!material.length || material.length===1 && material[0]!.length<4)return false;
  if(!isMakerHost(host,name,null) && !tokens(title).includes(requested[0]!))return false;
  const core=title.replace(/^(?:getting started|quick start(?: guide)?|product support|technical specifications|setup guide)\s*[-–—:|]\s*/i,"")
    .replace(/\s+(?:instruction manual|user guide|quick start guide)$/i,"");
  const actual=tokens(core.replace(/\s*[-|–]\s*(?:official (?:store|site)|specifications?|tech specs)\s*$/i,""));
  const omit=new Set([...requested.slice(0,brandLength),"specifications","features","specs","technical","overview","the","and"]);
  const filter=(v:string[])=>v.filter(x=>!omit.has(x)).join(" ");
  return filter(actual)===filter(requested) && (!model || tokens(title).join("").includes(tokens(model).join("")));
}
export function referenceMarket(url:URL):string|undefined {
  const segment=url.pathname.split("/").find(s=>/^[a-z]{2}[-_][a-z]{2}$/i.test(s));
  const suffix=url.hostname.split(".").at(-1);
  const country=suffix && /^[a-z]{2}$/i.test(suffix) && !/^(?:io|us)$/i.test(suffix)?suffix:undefined;
  const parts=url.pathname.split("/").filter(Boolean);
  const regionalDirectory=parts[0] && /^[a-z]{2}$/i.test(parts[0]) && /^[a-z]{2}$/i.test(parts[1]??"") &&
    new Intl.DisplayNames(["en"],{type:"region",fallback:"none"}).of(parts[0].toUpperCase()) ? parts[0] : undefined;
  const code=country ?? segment?.slice(3) ?? regionalDirectory ?? url.pathname.split("/").find(s=>/^(?:uk|gb|ca|au|eu)$/i.test(s));
  if(!code || /^(?:us|io|com|org|net)$/i.test(code))return;
  return /^[a-z]{2}$/i.test(code) ? code.toUpperCase().replace(/^GB$/,"UK") : undefined;
}
export function publishedDocument(hit:DiscoveredPage,q:{name:string;model:string|null},allowRegional=false):ResearchDocument|undefined {
  const url=checkPageUrl(hit.url,{});
  if(!url || /\/(?:blogs?|reviews?|comparisons?|forum|discussions|newsroom)\//i.test(url.pathname) ||
    /^(?:community|forum|forums)\./.test(url.hostname))return;
  const maker=isMakerHost(url.hostname,q.name,null);
  if(!maker && !retailerListing(url.href))return;
  if(/\/collections\//i.test(url.pathname) && !/\/products\/[^/]+\/?$/i.test(url.pathname))return;
  // Retail contents and mains accessories vary by market. Only default-market and
  // neutral pages enter the household ledger until a shopper locale is supported.
  const market=referenceMarket(url);
  if(market && !allowRegional || !market && !/\.(?:com|org|net|io|us)$/i.test(url.hostname))return;
  const lines=hit.markdown.split(/\r?\n/);
  const headings=lines.flatMap((line,i)=>/^#\s+/.test(line)?[{i,text:clean(line.replace(/^#\s+/,""))}]:[]);
  const named=(value:string)=>editionHeading(q.name,q.model,value,url.hostname);
  const title=hit.title.split(/\s+[|–]\s+/)[0]??"";
  const slug=tokens(url.pathname.split("/").filter(Boolean).at(-1)??"").join(" ");
  const withoutBrand=tokens(q.name).slice(1).join(" ");
  const exactPath=slug===tokens(q.name).join(" ") || slug===withoutBrand;
  const tableTitle=/^\|\s*(?:technical specifications|specifications|technical details)\s*\|$/i;
  let heading=headings.find(h=>named(h.text));
  // Some indexed product articles omit the heading. Require agreement between
  // exact publisher slug, title and any visible heading before reading that article.
  if(!heading && maker && exactPath && named(title) && !headings.length)heading={i:-1,text:title};
  if(!heading)return;
  const family=tokens(q.name).slice(1);
  const siblingHeading=(s:string)=>{
    const words=tokens(s);
    const identifiers=words.filter(w=>/[a-z]/.test(w) && /\d/.test(w) || /^(?:plus|ultra|pro|mini|max|bundle|lite|xl)$/.test(w));
    return family.some(t=>words.includes(t)) && identifiers.some(id=>!tokens(q.name+" "+(q.model??"")).includes(id));
  };
  const stop=(line:string)=>{
    const label=clean(line.replace(/^#+\s*/,""));
    return sectionEnd.test(label) || /^#+\s/.test(line) && (siblingHeading(label) || /^(?:optional accessories|replacement parts|bundles|customers also bought)\b/i.test(label));
  };
  const statements=new Set<string>(), specs=new Map<string,Set<string>>(),packed=new Set<string>();
  // On an exact publisher product URL a single, separately headed two-column
  // specification table can appear after press quotes or editorial sections.
  // Reject variation grids, multiple tables and subsequent product cards.
  if(maker && exactPath && heading.i>=0){
    const bounds=lines.slice(heading.i+1).findIndex(stop);
    const article=lines.slice(heading.i+1,bounds<0?undefined:heading.i+1+bounds);
    const starts=article.flatMap((l,i)=>tableTitle.test(l.trim())?[i]:[]);
    if(starts.length===1){
      const start=starts[0]!;
      const rows: [string,string][]=[];
      for(const line of article.slice(start+2)){
        if(!line.startsWith("|"))break;
        const cells=line.slice(1).replace(/\|$/,"").split("|").map(v=>v.trim());
        if(cells.length!==2 || /^(?:model|sku|mpn|variant|product(?: name)?)$/i.test(cells[0]!)){rows.length=0;break;}
        if(fields.test(cells[0]!) && cells[1] && cells[1].length<=140 && !prohibited.test(cells[1]))rows.push([cells[0]!.toLowerCase(),cells[1]]);
      }
      for(const [k,v] of rows){const values=specs.get(k)??new Set<string>();values.add(v);specs.set(k,values);}
    }
  }
  let carton=false;
  let resumedArticle=false;
  const paragraphs:string[]=[];
  const readerLines:string[]=[];
  for(let i=heading.i+1;i<lines.length;i++){
    const raw=lines[i]!,line=clean(raw);
    if(!line)continue;
    // Some stores insert a shopping module above the actual product article.
    // Resume only at a unique, emphasized introduction whose subject is the
    // exact edition. Nothing between the module and that introduction is evidence.
    if(!resumedArticle && /^frequently bought together$/i.test(line) && maker) {
      const restart:number[]=[];
      for(let j=i+1;j<Math.min(lines.length,i+60);j++){
        const later=lines[j]!.trim();
        if(/^#\s/.test(later) || /^#{2,4}\s+(?:reviews|related products)/i.test(later))break;
        const intro=/^\*\*(?:The )?(.{3,120}?) (?:is|comes with|offers) .+\*\*$/i.exec(later);
        if(intro && named(intro[1]!))restart.push(j);
      }
      if(restart.length===1){resumedArticle=true;carton=false;i=restart[0]!-1;continue;}
    }
    if(stop(line) || /^# /.test(line) && !named(clean(line.slice(2))) ||
      line.length<180 && /(?:[a-z][A-Z])/.test(line) && /[a-z](?:Pro|Mini|Ultimate|Max|Ultra|Plus)\b/.test(line))break;
    if(/^#+\s/.test(line)){
      if (line.length<=155 && !prohibited.test(line)) readerLines.push(line);
      carton=/^(?:what.s (?:included|in the box)|(?:package|box|carton) contents|in the box|included in the box)$/i.test(clean(line.replace(/^#+\s*/,"")));
      continue;
    }
    if(prohibited.test(line) || line.length>900)continue;
    if(!line.includes("|") && !/^#+ /.test(line)){
      if(line.length>=10) paragraphs.push(line);
      readerLines.push(line);
    }
    if(carton && /^\s*[-*+]\s+/.test(raw) && line.length<=85 && !/sold separately|not included|optional/i.test(line))packed.add(line);
    let next=i+1;
    if(!lines[next]?.trim())next++;
    const pair=fieldValue(line,lines[next]??"");
    if(pair && pair[1] && pair[1].length<=140 && !prohibited.test(pair[1])){
      const key=pair[0].toLowerCase(),values=specs.get(key)??new Set();
      values.add(pair[1]);specs.set(key,values);
    }
    if(hasInfo.test(line) && /\b(?:requires?|comes with|includes?|sold separately|before (?:first|initial) use|not included|you(?:’ll| will) need)\b/i.test(line))
      statements.add(line);
  }
  for(const [field,values] of specs){
    // Collapse only an affirmative presence flag beside an explicit positive cell count.
    if(field==="batteries included" && values.size===2 && values.has("Yes") && [...values].some(v=>/^[1-9]\d?\s*[×x]\s*(?:AAA?A?|CR\d{4}|9V)$/i.test(v)))values.delete("Yes");
  }
  const rows=[...specs].filter(([,values])=>values.size===1).map(([label,values])=>label+": "+[...values][0]);
  const notes=rows.filter(row=>hasInfo.test(row) || /: (?:yes|no)$/i.test(row)).slice(0,6);
  const details=paragraphs.flatMap(line=>line.split(/(?<=[.!?])\s+(?=[A-Z])/)).filter(line=>line.length<=195);
  const cues=[
    /^(?:connect (?:to|the|your)|pair (?:the|your)) .{2,120}\b(?:Bluetooth|USB|Wi-Fi|HDMI|2\.4G)\b/i,
    /^(?:compatible with|requires (?:a compatible|an? (?:iOS|Android|Windows))) .{2,100}/i,
    /^(?:(?:before|for) (?:first|initial) use|(?:fully )?charge (?:the|your)|(?:first )?wash (?:the|all))\b/i,
    /^(?:requires no electricity|no (?:software|assembly|tools|batteries) (?:is |are )?(?:needed|required))\.?$/i,
    /^(?:the .{2,36} (?:uses|requires)|requires?|you(?: will|’ll) need) .{0,160}\b(?:battery|batteries|roll of film|USB cable|adapter|power supply)\b/i,
    /^(?:comes with|includes) .{0,130}\b(?:cable|charger|adapter|batteries|filters)\b/i
  ];
  const instructions=cues.map(cue=>details.find(line=>cue.test(line) && (!/^no |^requires no /i.test(line) || paragraphs.includes(line)))).filter((v):v is string=>!!v);
  return {url:url.href,publisherSource:maker?"manufacturer":"listing",referenceMarket:market,editionName:heading.text,editionBound:true,readerText:[heading.text,...rows,...readerLines].join("\n").slice(0,55000),text:[heading.text,...rows,...statements].join(". ").slice(0,20000),packed:[...packed].slice(0,16),specifications:[...new Set([...notes,...instructions,...connectionGuidance(details)])].slice(0,8)};
}

// A publisher's annotated carton illustration is a source to inspect, never a
// list of purchases. Requiring an exact product slug and title retains the edition
// even on storefronts with many unrelated navigation and recommendation images.
export function contentsIllustration(hit:DiscoveredPage,q:{name:string;model:string|null}) {
  const product=checkPageUrl(hit.url,{});
  if(!product || !isMakerHost(product.hostname,q.name,null) || !/^\/products?\/[^/]+\/?$/i.test(product.pathname))return;
  const name=tokens(q.name);
  const slug=tokens(product.pathname.split("/").filter(Boolean).at(-1)??"").join(" ");
  if(![name.join(" "),name.slice(1).join(" ")].includes(slug) || !editionHeading(q.name,q.model,hit.title.split(/\s+[|–]\s+/)[0]??"",product.hostname))return;
  const heading=hit.markdown.search(/^#\s+/m);
  if(heading<0)return;
  const section=hit.markdown.slice(heading).split(/^#{1,4}\s+(?:related products|you (?:may|might) also like|recommended products|compare products|customer reviews)/im)[0]!;
  const matches=new Set<string>();
  for(const m of section.matchAll(/!\[([^\]]{0,160})\]\(([^)\s]{1,850})\)/g)){
    let asset:URL;
    try{asset=new URL(m[2]!,product);}catch{continue;}
    if(asset.origin!==product.origin || !checkPageUrl(asset.href,{}) || !/\.(?:png|jpe?g|webp)$/i.test(asset.pathname) ||
      [...asset.searchParams.keys()].some(k=>!["v","width","height"].includes(k)))continue;
    const descriptor=tokens(m[1]+" "+asset.pathname.split("/").at(-1)).join(" ");
    if(!/\b(?:what s (?:included|in the box)|whats (?:included|in the box)|box contents|package contents|kit contents)\b/.test(descriptor))continue;
    if(!name.slice(1).some(word=>word.length>=2 && descriptor.split(" ").includes(word)))continue;
    matches.add(asset.href);
  }
  return matches.size===1?[...matches][0]:undefined;
}

// Some support sites index the exact model instead of its retail name and omit
// the page heading from exported Markdown. Require independent agreement from
// the requested code, publisher title and URL before reading named spec fields.
export function modelSpecifications(hit:DiscoveredPage,q:{name:string;model:string|null}):ResearchDocument|undefined {
  const url=checkPageUrl(hit.url,{});
  if(!url || !isMakerHost(url.hostname,q.name,null) || referenceMarket(url) || url.search || url.hash)return;
  const codes=(q.model?[q.model]:q.name.split(/\s+/)).filter(s=>/^(?=[a-z0-9-]*[a-z])(?=[a-z0-9-]*\d)[a-z0-9][a-z0-9-]{2,39}$/i.test(s));
  const distinct=[...new Set(codes.map(s=>s.toUpperCase()))];
  if(distinct.length!==1)return;
  const model=distinct[0]!;
  if(!url.pathname.split("/").some(s=>s.toUpperCase()===model))return;
  const title=hit.title.split(/\s+[|–]\s+/)[0]!.trim().toUpperCase();
  if(![model+" SPECIFICATIONS",model+" TECHNICAL SPECIFICATIONS","SPECIFICATIONS FOR "+model].includes(title))return;
  const lines=hit.markdown.split(/\r?\n/).map(l=>l.trim().replace(/^(?:-\s+)+/,""));
  if(lines.some(l=>/^#\s/.test(l) && ![model,title].includes(l.slice(2).trim().toUpperCase()) ||
      /^#{1,4}\s+(?:compare|variants|other models|related products)/i.test(l)))return;
  const rows=new Map<string,string>();
  for(let i=0;i<lines.length;i++){
    const match=/^#{2,4}\s+(supplied battery|included battery|internal battery charge|charging method|usb power supply)$/i.exec(lines[i]!);
    if(!match)continue;
    let next=i+1;while(next<lines.length && !lines[next])next++;
    const field=match[1]!.toLowerCase(),v=lines[next]??"";
    if(!v || v.length>145 || /[<>@#{}\[\]|]|https?:|\b(?:except|varies|varies by|depending|different models|sold separately|not included)\b/i.test(v) ||
      (lines[next+1]?.trim() && !lines[next+1]!.startsWith("#")))return;
    if(/(?:supplied|included) battery/.test(field) && !/^(?:one |1\s*x?\s*)?(?:rechargeable |lithium[- ]ion )?battery(?: pack)?\s+(?=[a-z0-9-]*\d)[a-z0-9][a-z0-9-]{2,32}$/i.test(v))continue;
    if(rows.has(field) && rows.get(field)!==v)return;
    rows.set(field,v);
  }
  if(!rows.size)return;
  const specifications=[...rows].map(([k,v])=>k+": "+v);
  const text=[q.name,...specifications].join("\n");
  return {url:url.href,editionBound:true,editionName:q.name,publisherSource:"manufacturer",specifications,text,readerText:text};
}
