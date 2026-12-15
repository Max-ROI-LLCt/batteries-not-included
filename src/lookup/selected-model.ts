// The model and its manufacturer come from the exact product record acquired
// on this turn. A shopper message or a directory title cannot bind a selector.
import { publicModel, type RenderedPage } from "../luxor/browser";
import type { PublisherIdentity } from "./metadata";
import type { ResearchDocument } from "./lookup";
import { referenceMarket } from "./published-page";

export function selectorModel(identity:PublisherIdentity|undefined,url:string) {
  if(!identity || new URL(identity.url).origin!==new URL(url).origin)return;
  return [identity.mpn,identity.sku].find(publicModel);
}

export function selectedModelDocument(page:RenderedPage,identity:PublisherIdentity):ResearchDocument|undefined {
  const picked=page.selection;
  if(!picked || picked.model!==selectorModel(identity,page.url) || referenceMarket(new URL(page.url)))return;
  // Preserve semantics from an explicit field label. An unlabelled product card,
  // a cross-sell or a recommendation cannot create a required purchase.
  const rows=picked.text.split(/\n+/).map(x=>x.trim()).filter(Boolean);
  const fields=new Map<string,string>();
  for(const row of rows){
    const entry=/^(battery(?: type| requirements?)?|batteries (?:required|included)|included accessories|compatible (?:chargers?|adapters?|cables?|accessories)|tools required|assembly required|charging method):\s*(.{1,125})$/i.exec(row);
    if(!entry || /[<>@{}\[\]]|https?:|[;?]|\b(?:bundle|only if|except|instead|other models?)\b/i.test(entry[2]!))return;
    const field=entry[1]!.toLowerCase(),value=entry[2]!.trim();
    const compatibility=field.startsWith("compatible ");
    if(!compatibility && ![picked.model,"Model "+picked.model,picked.model+" specifications","Specifications for "+picked.model].some(s=>s.toLowerCase()===picked.heading.trim().toLowerCase()))return;
    if(field.startsWith("batter") && !/^(?:[1-9]\d?\s*(?:x\s*)?(?:AAAA|AAA|AA|9V|CR\d{4})\s*(?:batter(?:y|ies))?(?:\s*\((?:included|not included|sold separately)\))?|yes|no)$/i.test(value))return;
    if(field==="tools required" && !/^(?:none|no tools|(?:a )?(?:Phillips|flathead|flat-head) screwdriver)$/i.test(value))return;
    if(field==="assembly required" && !/^(?:yes|no)$/i.test(value))return;
    if(fields.has(field) && fields.get(field)!==value)return;
    fields.set(field,value);
  }
  if(!fields.size)return;
  const specifications=[...fields].map(([field,value])=>field+": "+value);
  // Compatibility and carton fields remain source notes. Only explicitly scoped
  // battery/installation fields enter the literal requirement extractor.
  const text=[identity.name,...specifications.filter(row=>!/^compatible |^included accessories:/.test(row))].join(". ");
  return {url:page.url,editionName:identity.name,editionBound:true,publisherSource:"manufacturer",text,
    readerText:[picked.heading,...rows].join("\n"),specifications};
}

// An accessory listing can answer "what works with this model?" even when it
// cannot say which bundle the shopper owns. Keep that evidence out of item counts.
export function listedCompatibility(page:{url:string;title:string;markdown:string},query:{name:string;model:string|null}):string|undefined {
  const u=new URL(page.url);
  if(u.protocol!=="https:" || u.username || u.password || u.search || u.hash || referenceMarket(u))return;
  const requested=/^([a-z][a-z0-9]{1,24})\s+([a-z0-9.-]{2,40})$/i.exec(query.name.trim());
  if(!requested || !publicModel(requested[2]) || query.model && query.model.toUpperCase()!==requested[2].toUpperCase())return;
  const brand=requested[1]!,model=requested[2]!.toUpperCase();
  const domain=u.hostname.split(".").at(-2)?.toLowerCase();
  if(![brand.toLowerCase(),brand.toLowerCase()+"-usa",brand.toLowerCase()+"-us"].includes(domain??"") || !/\/(?:p|products?)\//i.test(u.pathname))return;
  const headings=page.markdown.split(/\r?\n/).filter(line=>/^#\s+/.test(line));
  if(headings.length!==1)return;
  const hit=/^#\s+([a-z0-9]+)\s+([a-z0-9.-]+)\s+([a-z0-9 -]{2,54}\b(?:adapter|charger|cable)) for ([a-z0-9., /-]+)$/i.exec(headings[0]!.trim());
  if(!hit || hit[1]!.toLowerCase()!==brand.toLowerCase() || !publicModel(hit[2]) || hit[2]!.toLowerCase()!==u.pathname.split("/").filter(Boolean).at(-1)?.toLowerCase())return;
  const models=hit[4]!.trim().split(/\s*(?:\/|,|\band\b)\s*/i);
  if(!models.every(publicModel) || !models.some(s=>s.toUpperCase()===model))return;
  const title=page.title.toUpperCase();
  if(!title.includes(hit[2]!.toUpperCase()) || !title.includes(hit[3]!.toUpperCase()) || !title.includes(model))return;
  return "Compatible "+hit[3]!.split(" ").at(-1)!.toLowerCase()+": "+hit[2]+" "+hit[3]+".";
}
