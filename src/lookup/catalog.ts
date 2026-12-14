// Public, edition-bound discovery. Catalog entries identify the product and link to publisher documents.
// Only narrow literal claims from those documents can become household requirements.
import type { LookupFinding, ProductCategory } from "../core";
import { retailerListing } from "../core/listing";
import { DEFAULT_PAGE_LIMITS, fetchDocument, htmlToText } from "./page";
import { publisherDiscovery } from "./publisher";
import type { PublisherIdentity } from "./metadata";
import { manualText } from "./manual";
import { pageFacts } from "./facts";
export { pageFacts } from "./facts";
import type { ResearchDocument } from "./lookup";

export interface ProductQuery { followup?:boolean; publisherUrl?:string; name: string; model: string | null; listingUrl?: string; category?: ProductCategory }
export interface SourceLead {
  stage: string;
  identity?: PublisherIdentity;
  remaining?: boolean;
  name?: string;
  model?: string;
  choices?: string[];
  finding?: LookupFinding;
  document?: ResearchDocument;
  requests?: number;
  fetchFailure?: string;
}
export type Discover = (q: ProductQuery) => Promise<SourceLead>;

const hasbro = "https://instructions.hasbro.com";
const portal = "https://pip.raspberrypi.com";
const microcontrollers = portal + "/categories/609-microcontroller-boards";
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const titleKey = (text: string) => words(text).replace(/ for (?:kids|children) ages? \d+ and up$/, "").replace(/^(?:hasbro(?: gaming| games)?|milton bradley|mb) /, "").replace(/\b(?:board game|game)\b/g, "").replace(/\s+/g, "");
type Read = (url: string, limit?: number, timeoutMs?: number) => Promise<{text: string; url: string; pdf: boolean; sha256: string} | undefined>;
interface Entry { sku: string; name: string; slug: string; description?: string; pdf?: Array<{url?:string;size?:number}> }
function catalogData(html: string) {
  const raw = /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1];
  if (!raw) return;
  try { return JSON.parse(raw).props?.pageProps?.instructions; } catch { return; }
}
function entry(value: unknown): value is Entry {
  if (!value || typeof value !== "object") return false;
  const v = value as Entry;
  return typeof v.name === "string" && v.name.length <= 300 && typeof v.sku === "string" &&
    /^[a-z0-9-]{3,25}$/i.test(v.sku) && typeof v.slug === "string" && /^[a-z0-9-]{1,350}$/i.test(v.slug);
}

async function hasbroSource(q: ProductQuery, read: Read, index: Entry[]): Promise<SourceLead> {
  const key = titleKey(q.name);
  const model = q.model?.toUpperCase() ?? q.name.match(/\b(?:[A-Z]\d{4}|\d{5})\b/i)?.[0]?.toUpperCase();
  const base = model ? index.filter(r => r.sku === model) : index.filter(r => titleKey(r.name) === key);
  // Never substitute a SKU when the supplied product name points to a different family.
  const withoutSku = model ? titleKey(q.name.replace(new RegExp("\\b" + model.replace(/[^a-z0-9-]/gi,"") + "\\b","i"), "")) : key;
  const exact = [...new Map(base.filter(r => !model || !withoutSku || withoutSku === "hasbro" || titleKey(r.name).includes(withoutSku)).map(r=>[r.sku,r])).values()];
  if (exact.length > 1) return {stage:"catalog_ambiguous",choices:exact.slice(0,4).map(r=>r.sku)};
  if (exact.length === 1 && !model && q.category === "board game" && !/\b(?:hasbro|milton bradley|mb)\b/i.test(q.name))
    return {stage:"catalog_confirm_edition",choices:[exact[0]!.sku]};
  if (exact.length !== 1) return {stage:"catalog_no_match"};
  const row = exact[0]!;
  const url = hasbro + "/en-us/instruction/" + row.slug;
  const detail = await read(url, 2_600_000);
  if (!detail || detail.url !== url) return {stage:"catalog_detail_unavailable"};
  const group = catalogData(detail.text)?.filtered_instructions;
  const detailRow = Array.isArray(group) ? group.flat().filter(entry).find(r => r.sku === row.sku && r.slug === row.slug) : undefined;
  if (typeof detailRow?.description !== "string") return {stage:"catalog_detail_mismatch"};
  const product = {url, text: [row.name,row.sku,htmlToText(detailRow.description)].join(". ")};
  const primary = pageFacts(row.name,row.sku,product,true);
  const link = [...detail.text.matchAll(/\bhref="(\/api\/download\/[^"?#]+\.pdf)"/gi)]
    .find(m=>m[1]!.toUpperCase().startsWith("/API/DOWNLOAD/"+row.sku+"_"))?.[1];
  // The publisher names its CDN file and byte length on the SKU detail page.
  // Fetch that exact file directly; on oversize files keep the product facts.
  const asset = detailRow.pdf?.[0];
  let download = link ? hasbro+link : null;
  if (typeof asset?.url === "string") {
    const u = URL.canParse(asset.url) ? new URL(asset.url) : null;
    if (u?.protocol === "https:" && u.hostname === "assets-us-01.kc-usercontent.com" && !u.username && !u.password && !u.port &&
        !u.search && !u.hash && u.pathname.split("/").at(-1)?.toUpperCase().startsWith(row.sku) && /\.pdf$/i.test(u.pathname)) download = u.href;
  }
  const oversize = typeof asset?.size === "number" && asset.size > 6_000_000;
  const acquired = download && !oversize ? await read(download) : undefined;
  const manual = acquired?.pdf && acquired.url === download ? acquired : undefined;
  let secondary = manual ? pageFacts(row.name,row.sku,manual,true) : undefined;
  if (manual && new RegExp("\\b"+row.sku+"\\b","i").test(manual.text) && /^[a-f0-9]{64}$/.test(manual.sha256)) {
    secondary ??= {source:"manufacturer",host:new URL(manual.url).hostname,url:manual.url,document:true,
      canonicalName:row.name, extraction:{product_name:row.name,model_or_identifier_if_visible:row.sku,identified:true,
        batteries:[],tools:[],other_items:[],assembly:"unknown",charge_needed:"unknown",account_or_app_setup:"unknown",
        estimated_prep_minutes:null,question_for_user:null}};
    secondary.manualSha256 = manual.sha256;
  }
  return { stage: manual ? "catalog_manual" : oversize ? "catalog_manual_oversize" : "catalog_product", name:row.name, model:row.sku,
    finding: primary && secondary ? {...primary,supplement:secondary} : primary ?? secondary, document:manual ?? product };
}

async function raspberrySource(q: ProductQuery, read: Read): Promise<SourceLead> {
  if (q.model && !words(q.name).endsWith(words(q.model))) return {stage:"catalog_no_match"};
  const index = await read(microcontrollers);
  if (!index || index.url !== microcontrollers) return {stage:"catalog_unavailable"};
  const anchors = [...index.text.matchAll(/<a\b[^>]*\shref="([^"]+)"[^>]*>([\s\S]{0,450}?)<\/a>/gi)];
  const match = anchors.find(a => /^\/categories\/\d+-[\w-]+$/.test(a[1]!) && words(htmlToText(a[2]!).replace(/^Browse\s+/i,"")) === words(q.name));
  if (!match) return {stage:"catalog_no_match"};
  // This is a guide for a programming workflow, shared by the models actually listed by the issuer.
  const guide = anchors.find(a=>a[1]!.startsWith("https://pip-assets.raspberrypi.com/categories/609-microcontroller-boards/documents/") && /-getting-started-with-pico\.pdf$/i.test(a[1]!));
  const doc = guide && await read(guide[1]!);
  if (!doc?.pdf || doc.url !== guide?.[1]) return {stage:"catalog_guide_unavailable"};
  const section = doc.text.replace(/\s+/g," ").match(/To follow this guide you need the following items:\s*(.{20,420}?)(?=For some of the later steps|1\.2\.)/i)?.[1];
  const items = section?.split(/[•●]/).map(t=>t.trim()).filter(Boolean);
  const name = htmlToText(match[2]!).replace(/^Browse\s+/i,"");
  if (!items || items.length < 2 || items.length > 6) return {stage:"catalog_workflow",name,document:doc};
  const finding: LookupFinding = { source:"manufacturer", canonicalName:name, host:new URL(doc.url).hostname, url:doc.url, document:true,
    advice:"For the manufacturer's programming guide you need: " + items.join(", ") + ".",
    extraction:{ product_name:name, identified:true, model_or_identifier_if_visible:null, batteries:[], tools:[], other_items:[], assembly:"unknown",
      charge_needed:"unknown",account_or_app_setup:"unknown",estimated_prep_minutes:null,question_for_user:null }};
  return {stage:"catalog_workflow",name,document:doc,finding};
}

// A distributor subject catalog contains multiple editions and replacement parts. Restrict
// name matching to catalog titles, and confirm any piece count on the individual product.
async function educationSource(q: ProductQuery, read: Read): Promise<SourceLead> {
  const base = "https://www.robot-advance.com/EN/";
  const indexUrl = base + "cat-learning-resources-340.htm";
  const index = await read(indexUrl, 500_000, 4250);
  if (index?.url !== indexUrl) return {stage:"catalog_unavailable"};
  const pieces = q.name.match(/\b(\d{1,3})[- ]piece\b/i)?.[1];
  const normalize = (v: string) => words(v.replace(/(\d+)\.0\b/g, "$1").replace(/Learning Resources/ig,""));
  const wanted = normalize(q.name.replace(/\b\d{1,3}[- ]piece\b/i, "").replace(/\bLER\s*\d{3,6}\b/i,"")).split(" ").filter(Boolean);
  if (wanted.length < 2) return {stage:"catalog_no_match"};
  const matches = new Map<string,string>();
  for (const a of index.text.matchAll(/<a\b[^>]*href="(art-[a-z0-9-]+-\d+\.htm)"[^>]*title="([^"<>]{3,140})"/gi)) {
    const title = htmlToText(a[2]!);
    const tokens = normalize(title).split(" ");
    if (!wanted.every(w=>tokens.includes(w))) continue;
    if (tokens.some(w=>/^(?:deluxe|mini|rechargeable|classroom|pro|plus|\d+)$/.test(w) && !wanted.includes(w))) continue;
    matches.set(a[1]!,title);
  }
  if (matches.size !== 1) return {stage:matches.size ? "catalog_ambiguous_title" : "catalog_no_match"};
  const [link,name] = [...matches][0]!;
  const page = await read(base + link, 500_000);
  if (page?.url !== base + link) return {stage:"catalog_detail_unavailable"};
  const heading = htmlToText(page.text.match(/<h1\b[^>]*itemprop="name"[^>]*>([^<]+)<\/h1>/i)?.[1] ?? "");
  const sku = page.text.match(/Manufacturer Reference\s*:\s*(LER[0-9]{3,6})\s*</i)?.[1];
  const section = page.text.match(/id="tab_desc">([\s\S]{1,45000}?)<div[^>]*id="tab_(?:contenu|video)"/i)?.[1];
  if (!sku || heading !== name || !section || q.model && q.model.replace(/\s/g,"").toUpperCase() !== sku)
    return {stage:"catalog_detail_mismatch"};
  const text = htmlToText(section);
  if (pieces && !new RegExp("\\b(?:number of pieces\\s*:\\s*" + pieces + "|" + pieces + "[- ]pieces?)\\b","i").test(text))
    return {stage:"catalog_set_mismatch"};
  const product = {url:page.url,text:[name,sku,text].join(". ")};
  const finding = pageFacts(name,sku,product,false);
  const guides = [...new Set([...page.text.matchAll(/<a\b[^>]*href="(pj-[a-z0-9-]+-\d+\.pdf)"[^>]*>([\s\S]{1,250}?)<\/a>/gi)]
    .filter(m=>/manual|instructions?|guide/i.test(htmlToText(m[2]!))).map(m=>base + m[1]))];
  const manual = guides.length === 1 ? await read(guides[0]!) : undefined;
  // Numeric SKU printed on the manual cover binds a distributor's link to this edition.
  const bound = manual?.pdf && manual.url === guides[0] && new RegExp("\\bLER\\s*" + sku.slice(3) + "\\b","i").test(manual.text.slice(0,1400));
  const supplement = bound ? pageFacts(name,sku,manual!,false) : undefined;
  return {stage:bound ? "distributor_manual" : "distributor_product", name, model:sku, document:bound ? manual : product,
    finding:finding && supplement ? {...finding,supplement} : finding ?? supplement};
}

/** A maker's model lookup redirects to its edition page. Read visible specification cells only. */
async function brotherSource(q: ProductQuery, read: Read): Promise<SourceLead> {
  const model = q.model?.toUpperCase();
  if (!model || !/^PT-?[A-Z]?\d{2,4}[A-Z]?$/.test(model)) return {stage:"no_catalog"};
  const sku = model.replace("-", "");
  const origin = "https://www.brother-usa.com";
  const page = await read(origin + "/products/" + sku, 1_500_000);
  if (!page || page.url !== origin + "/p/label-makers/" + sku) return {stage:"catalog_detail_unavailable"};
  const title = htmlToText(page.text.match(/<h1\b[^>]*>([\s\S]{1,500}?)<\/h1>/i)?.[1] ?? "");
  const printedModel = title.match(/\bPT-?[A-Z]?\d{2,4}[A-Z]?\b/i)?.[0];
  const requested = words(q.name.replace(/\bPT-?[A-Z]?\d{2,4}[A-Z]?\b/ig, "")).split(" ").filter(Boolean);
  if (printedModel?.replace("-", "").toUpperCase() !== sku || !requested.every(w => words(title).split(" ").includes(w)))
    return {stage:"catalog_detail_mismatch"};
  const cells = new Map<string, Set<string>>();
  for (const row of page.text.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const columns = [...row[1]!.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(c => htmlToText(c[1]!).trim());
    if (columns.length !== 2) continue;
    const key = columns[0]!.replace(/‡$/, "");
    const values = cells.get(key) ?? new Set<string>();
    values.add(columns[1]!);
    cells.set(key, values);
  }
  const value = (key: string) => cells.get(key)?.size === 1 ? [...cells.get(key)!][0] : undefined;
  const spec = value("Power Supply Specification");
  const carton = value("Carton Contents");
  // Salesforce storefronts can carry edition-specific features in the selected product record.
  // Extract only bounded literal fields for this SKU, excluding accessory recommendations.
  const features: string[] = [];
  const data = page.text.match(/<script\b[^>]*id=["']mobify-data["'][^>]*>([\s\S]{1,1000000}?)<\/script>/i)?.[1];
  if (data) try {
    const queries = JSON.parse(data)?.__PRELOADED_STATE__?.__reactQuery?.queries;
    if (Array.isArray(queries) && queries.length <= 300) {
      const records = queries.map(q=>q?.state?.data).filter(p=>p?.id === sku && p?.type?.item === true && typeof p?.name === "string" && words(p.name) === words(title));
      if (records.length === 1) for (const [field,value] of Object.entries(records[0])) {
        if (/^c_productFeaturesText\d{1,2}$/.test(field) && typeof value === "string" && value.length <= 250) features.push(value);
      }
    }
  } catch { /* keep visible spec and carton on unfamiliar storefront versions */ }
  const text = [title, spec, ...features, carton && "Carton contents: " + carton].filter(Boolean).join(". ");
  const document = {url:page.url, text};
  const choice = spec?.match(/^(\d{1,2}) (AAAA|AAA|AA) batteries \(not included\)\s*,\s*AC adapter \(not included\)$/i);
  const tape = carton?.split(",").map(v=>v.trim()).find(v => v.length < 130 && /\b(?:starter|sample)\b/i.test(v) && /\btape\b/i.test(v));
  if (!choice || Number(choice[1]) < 1 || Number(choice[1]) > 24) {
    const finding = pageFacts(title,printedModel,document,true);
    if (tape && finding) finding.advice = "In the carton: " + tape + ".";
    return {stage:"catalog_product",name:title,model:printedModel,document,finding};
  }
  const finding: LookupFinding = {source:"manufacturer", canonicalName:title, url:page.url, host:new URL(page.url).hostname,
    powerChoice:{count:Number(choice[1]),type:choice[2]!.toUpperCase()}, ...(tape ? {advice:"In the carton: " + tape + "."} : {}),
    extraction:{product_name:title, identified:true, model_or_identifier_if_visible:printedModel, batteries:[],tools:[],other_items:[],
      charge_needed:"unknown",assembly:"unknown",account_or_app_setup:"unknown",estimated_prep_minutes:null,question_for_user:null}};
  return {stage:"catalog_power_options", name:title, model:printedModel, document, finding};
}

async function retailerSource(q: ProductQuery, read: Read): Promise<SourceLead> {
  const listing = q.listingUrl && retailerListing(q.listingUrl);
  if (!listing) return {stage:"no_catalog"};
  const page = await read(listing.url,2_000_000);
  const final = page && retailerListing(page.url);
  if (!page || !final || new URL(final.url).hostname !== new URL(listing.url).hostname || final.sku !== listing.sku) return {stage:"listing_unavailable"};
  const products = [];
  for (const m of page.text.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    if (m[1]!.length > 200_000) continue;
    try {
      const json = JSON.parse(m[1]!);
      for (const item of (Array.isArray(json) ? json : json?.["@graph"] ?? [json])) {
        if (item?.["@type"] !== "Product" || typeof item.name !== "string" || item.name.length > 180) continue;
        if (String(item.sku ?? "").toUpperCase() === listing.sku.toUpperCase()) products.push(item);
      }
    } catch { /* invalid structured metadata is not evidence */ }
  }
  if (products.length !== 1) return {stage:"listing_identity_unverified"};
  const item = products[0]!;
  if (q.name !== listing.name) {
    const requested = words(q.name).split(" ").filter(Boolean);
    const title = words(item.name).split(" ");
    const model = q.model?.replace(/[^a-z0-9]/gi,"").toLowerCase();
    const itemModel = String(item.mpn ?? item.model ?? "").replace(/[^a-z0-9]/gi,"").toLowerCase();
    if (!requested.every(w=>title.includes(w)) || model && itemModel !== model && !words(item.name).replaceAll(" ","").includes(model))
      return {stage:"listing_identity_mismatch"};
  }
  const props = Array.isArray(item.additionalProperty) ? item.additionalProperty.slice(0,40)
    .filter((v: {name?: string; value?: string})=>typeof v?.name === "string" && typeof v.value === "string")
    .map((v: {name:string; value:string})=>v.name+": "+v.value) : [];
  const doc = {url:page.url, text:[item.name,listing.sku,htmlToText(typeof item.description === "string" ? item.description : ""),...props].join(". ")};
  return {stage:"listing_product",name:item.name,document:doc,finding:pageFacts(item.name,listing.sku,doc,false)};
}

export function createDiscovery(f: typeof fetch = fetch, now = Date.now): Discover {
  const publisher = publisherDiscovery(f,now);
  let cached: { rows: Entry[]; until: number } | undefined;
  return async q => {
    const start = now();
    let requests = 0;
    let fetchFailure: string | undefined;
    const read: Read = async (url,limit=6_000_000,timeoutMs=2500) => {
      const remaining = 5500 - (now()-start);
      if (requests >= 3 || remaining < 150) return;
      requests++;
      const d = await fetchDocument(url,{...DEFAULT_PAGE_LIMITS,maxBytes:limit,timeoutMs:Math.min(timeoutMs,remaining)},f);
      if (!d.ok) { fetchFailure = d.reason; return; }
      if (d.contentType === "application/pdf") {
        const text = await manualText(d.bytes,start+5500);
        return text.trim() ? {text,url:d.finalUrl,pdf:true,sha256:d.sha256} : undefined;
      }
      return {text:new TextDecoder().decode(d.bytes),url:d.finalUrl,pdf:false,sha256:d.sha256};
    };
    try {
      let result: SourceLead;
      if (q.listingUrl && retailerListing(q.listingUrl)) result = await retailerSource(q,read);
      else if(q.listingUrl || q.publisherUrl) return await publisher(q);
      else if (/^PT-?[A-Z]?\d{2,4}[A-Z]?$/i.test(q.model ?? "") && (/\bbrother\b/i.test(q.name) || q.name === q.model || /\bp-touch\b/i.test(q.name))) result = await brotherSource(q,read);
      else if (/^learning resources\b/i.test(q.name)) result = await educationSource(q,read);
      else if (/^raspberry pi pico\b/i.test(q.name)) result = await raspberrySource(q,read);
      else if (/\b(?:hasbro|milton bradley)\b|^MB\s/i.test(q.name) || q.category === "board game" || /^[a-z]\d{4}$/i.test(q.model ?? "")) {
        if (!cached || now() >= cached.until) {
          const page = await read(hasbro+"/en-us",2_600_000);
          const rows = page && page.url === hasbro+"/en-us" && catalogData(page.text)?.search_instructions;
          if (!Array.isArray(rows) || rows.length > 15_000) return {stage:"catalog_unavailable", requests, fetchFailure};
          cached = { rows: rows.filter(entry).map(({sku,name,slug})=>({sku,name,slug})), until:now()+3600_000 };
        }
        result = await hasbroSource(q,read,cached.rows);
      } else return await publisher(q);
      return {...result,requests,fetchFailure};
    } catch { return {stage:"catalog_unavailable",requests}; }
  };
}

export const discoverSources = createDiscovery();
