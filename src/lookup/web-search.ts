// Search providers nominate public pages. Snippets, generated answers and image thumbnails cannot supply household facts.
import { maskModelSuffix } from "../core/text";
import { visualIdentity } from "../vision/identity";
import { tokens } from "./metadata";
import { isMakerHost } from "./lookup";
import { checkPageUrl } from "./page";
import type { SourceRequest } from "./staged";

export interface DiscoveredPage {url:string; title:string; markdown:string}
export interface ReferenceImage {url:string; caption:string; page?:string}
export interface DiscoveryResult {
  urls:string[]; stage:string; reservedBasicCredits?:number; pages?:DiscoveredPage[]; images?:ReferenceImage[];
}
export interface DiscoveryRoute {
  extract?(url:string,title:string):Promise<DiscoveryResult>;
  discover(q: SourceRequest, missing: readonly string[], recovery: boolean, publishers?:readonly string[]): Promise<DiscoveryResult>;
}
const phrases: Record<string, string> = {
  power: "power requirements", provision: "included in the box", charging: "first charge",
  software: "app setup compatibility", supplies: "required accessories", components: "batteries for each component",
  tools: "installation tools", connectivity: "connection requirements", assembly: "assembly",
  alternatives: "compatible power sources", opening: "getting started", demonstration: "demo batteries",
};

function queryIdentity(q: SourceRequest): string | undefined {
  const name = (q.publisherName ?? q.name).trim();
  const fields = [name, q.model ?? ""];
  if (!name || fields.some(s => s.length > 100 || /[@:/=\n]|\b(?:my|our|password|serial number|phone number|address|email|street|avenue)\b|\b\d{3}[- .]\d{3}[- .]\d{4}\b/i.test(maskModelSuffix(s)))) return;
  return [name, q.model && !name.toLowerCase().includes(q.model.toLowerCase()) ? q.model : ""].filter(Boolean).join(" ");
}

async function boundedJson(response: Response, ceiling=380000) {
  if (!response.ok || !response.body) { void response.body?.cancel(); throw Error("http_" + response.status); }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "", size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > ceiling) { await reader.cancel(); throw Error("too_large"); }
    text += decoder.decode(next.value, {stream:true});
  }
  return JSON.parse(text + decoder.decode());
}

export function webDiscovery(provider: "tavily" | "wikimedia" | "ifixit", reserve: () => Promise<boolean>, apiKey?: string, send: typeof fetch = fetch): DiscoveryRoute {
  const extract=async(url:string,title:string):Promise<DiscoveryResult>=>{
    const empty=(stage:string,reservedBasicCredits=0)=>({stage,urls:[],reservedBasicCredits});
    if(!apiKey || !checkPageUrl(url,{}))return empty("tavily_extract_unavailable");
    if(!await reserve())return empty("tavily_extract_limit");
    try{
      const response=await send("https://api.tavily.com/extract",{method:"POST",redirect:"error",signal:AbortSignal.timeout(6500),
        headers:{"content-type":"application/json",authorization:"Bearer "+apiKey},
        body:JSON.stringify({urls:[url],extract_depth:"basic",format:"markdown",timeout:5,include_usage:true})});
      const data=await boundedJson(response,700000);
      const result=Array.isArray(data.results)?data.results.find((r:{url?:string})=>r?.url===url):undefined;
      if(typeof result?.raw_content!=="string" || !result.raw_content.trim())return empty("tavily_extract_empty",1);
      return {stage:"tavily_extract_page",reservedBasicCredits:1,urls:[url],pages:[{url,title,markdown:result.raw_content.slice(0,100000)}]};
    }catch{return empty("tavily_extract_unavailable",1);}
  };
  return {...(provider==="tavily"?{extract}:{}),async discover(q, missing, recovery, publishers) {
    const identity = queryIdentity(q);
    let credits=0;
    const stage = (suffix:string) => ({urls:[] as string[], stage:provider+"_"+suffix, reservedBasicCredits:credits});
    if (!identity || provider==="tavily" && !apiKey) return stage("unavailable");
    if (!await reserve()) return stage("limit");
    const signal = AbortSignal.timeout(provider==="tavily"?11000:3800);
    try {
      let raw: unknown[];
      const pages:DiscoveredPage[]=[], images:ReferenceImage[]=[];
      if (provider === "tavily") {
        const focus = missing.map(f => phrases[f]).filter(Boolean).slice(0,3).join(" ");
        const observation=visualIdentity(q.visual);
        const clue=observation?.gtin ?? observation?.traits.slice(0,2).join(" ") ?? "";
        const alias=q.manufacturerLead && /^[A-Za-z][A-Za-z .&-]{2,59}$/.test(q.manufacturerLead)?q.manufacturerLead:"";
        const query = publishers!==undefined ? [identity,alias,"official product specifications",focus].filter(Boolean).join(" ") : recovery ? [identity,clue,focus].filter(Boolean).join(" ")+" specifications box contents setup" : [identity,observation?.gtin,"specifications what's included first use"].filter(Boolean).join(" ");
        credits=1;
        const response = await send("https://api.tavily.com/search", {method:"POST",redirect:"error",signal,
          headers:{"content-type":"application/json", authorization:"Bearer "+apiKey},
          body:JSON.stringify({query, search_depth:"basic", max_results:6, auto_parameters:false, include_answer:false, include_raw_content:"markdown",
            include_images:true,include_image_descriptions:true,include_usage:true,country:"united states",
            ...(publishers?.length?{include_domains:publishers.slice(0,2)}:{})})});
        const data = await boundedJson(response,1800000);
        for(const hit of Array.isArray(data?.results)?data.results.slice(0,6):[]){
          if(typeof hit?.url==="string" && hit.url.length<1200 && checkPageUrl(hit.url,{}) &&
             typeof hit.raw_content==="string" && typeof hit.title==="string")
            pages.push({url:hit.url,title:hit.title.slice(0,240),markdown:hit.raw_content.slice(0,100000)});
        }
        for(const hit of Array.isArray(data?.images)?data.images.slice(0,8):[]){
          const url=typeof hit==="string"?hit:hit?.url;
          if(typeof url==="string" && url.length<1200 && checkPageUrl(url,{}))
            images.push({url,caption:typeof hit.description==="string"?hit.description.slice(0,500):"",
              page:typeof hit.source_url==="string" && checkPageUrl(hit.source_url,{})?hit.source_url:undefined});
        }
        raw = Array.isArray(data?.results) ? data.results.slice(0,6).map((x:{url?:unknown}|null)=>x?.url) : [];
      } else if(provider==="ifixit") {
        const get=async (path:string)=>boundedJson(await send("https://www.ifixit.com/api/2.0/"+path,{method:"GET",signal,redirect:"error"}));
        const search=await get("search/"+encodeURIComponent(recovery && q.model ? q.model : identity)+"?filter=device&limit=3");
        const words=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
        const rows=Array.isArray(search?.results)?search.results.slice(0,3):[];
        const match=rows.filter((r:{title?:string;namespace?:string})=>r?.namespace==="CATEGORY" && typeof r.title==="string" &&
          (words(r.title)===words(identity) || words(r.title)===words(q.name)));
        raw=[];
        if(match.length===1){
          const wiki=await get("wikis/CATEGORY/"+encodeURIComponent(match[0].title.replace(/ /g,"_")));
          if(wiki.title===match[0].title && typeof wiki.contents_raw==="string"){
            for(const link of wiki.contents_raw.slice(0,100000).matchAll(/\[link\|(https?:\/\/[^|\]\s]+)\|/gi))
              raw.push(link[1]!.replace(/^http:/i,"https:"));
          }
        }
      } else {
        // References on public encyclopedia pages can lead to the original publisher. Never extract claims from the encyclopedia.
        const url = new URL("https://en.wikipedia.org/w/api.php");
        url.search = new URLSearchParams({action:"query",generator:"search",gsrsearch: recovery && q.model ? '"'+q.model+'"' : identity,
          gsrnamespace:"0",gsrlimit:recovery?"5":"2",prop:"extlinks",ellimit:"250",format:"json",formatversion:"2"}).toString();
        const data = await boundedJson(await send(url.href,{method:"GET",signal,redirect:"error",headers:{"User-Agent":"BatteriesNotIncluded/0.12 (+https://batteries.kinganlogic.com/)"}}));
        raw = (Array.isArray(data?.query?.pages) ? data.query.pages : []).flatMap((p:{extlinks?:{url?:unknown}[]})=>
          Array.isArray(p?.extlinks) ? p.extlinks.map(l=>l?.url) : []);
      }
      const terms=identity.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      const urls=[...new Set(raw.filter((x):x is string=>typeof x==="string" && x.length<1200 && !!checkPageUrl(x,{})))];
      const relevance=(url:string)=>terms.reduce((n,t)=>n+(url.toLowerCase().includes(t)?1:0),0);
      return {pages,images,reservedBasicCredits:credits,urls:urls.sort((a,b)=>relevance(b)-relevance(a)).slice(0,48),stage:provider+(urls.length?"_links":"_empty")};
    } catch(error) {
      const message=error instanceof Error ? error.message : "";
      return stage(/^http_\d{3}$|^too_large$/.test(message)?message:"unavailable");
    }
  }};
}

export function configuredDiscovery(env: {PRODUCT_SEARCH_PROVIDER?:string; TAVILY_API_KEY?:string; PRODUCT_SEARCH_DAILY_CAP?:string}, consume:(kind:string,cap:number)=>Promise<boolean>,send:typeof fetch=fetch) {
  const p=env.PRODUCT_SEARCH_PROVIDER;
  const cap=Number(env.PRODUCT_SEARCH_DAILY_CAP);
  if ((p!=="tavily" && p!=="ifixit") || !Number.isInteger(cap) || cap<=0 || cap>150 || p==="tavily" && !env.TAVILY_API_KEY) return;
  const primary=webDiscovery(p,()=>consume("product-search-"+p,cap),env.TAVILY_API_KEY,send);
  if(p==="ifixit")return primary;
  const references=webDiscovery("ifixit",()=>consume("product-reference",cap),undefined,send);
  return {extract:primary.extract,async discover(q:SourceRequest,missing:readonly string[],recovery:boolean,publishers?:readonly string[]) {
    const first=await primary.discover(q,missing,recovery,publishers);
    if(first.urls.length || first.stage.endsWith("_limit"))return first;
    const other=await references.discover(q,missing,recovery);
    return {...first,urls:[...new Set([...first.urls,...other.urls])],reservedBasicCredits:first.reservedBasicCredits,stage:first.stage+"+"+other.stage};
  }};
}

// A public reference image may identify where to search. Even a perfect match does
// not establish the retail package or any preparation requirement.
export function publisherDomains(result:DiscoveryResult,name:string) {
  const hosts=new Set<string>();
  for(const raw of [...result.urls,...(result.images??[]).flatMap(i=>[i.page,i.url])]){
    if(!raw)continue;
    const host=checkPageUrl(raw,{})?.hostname;
    if(!host || !isMakerHost(host,name,null))continue;
    const labels=host.split(".");
    const suffix=/^(?:com|co|org|net)$/.test(labels.at(-2)??"") && labels.at(-1)?.length===2?3:2;
    hosts.add(labels.slice(-suffix).join("."));
  }
  // A broad first search often returns only shops. Corroborated brand + family
  // titles can direct one independent search. A guessed domain is never evidence.
  if (!hosts.size) {
    const [brand,family] = tokens(name);
    if (brand && family && /^[a-z]{4,24}$/.test(brand) && !/^(?:smart|wireless|digital|portable|electric|bluetooth|compact|black|camera|mini|gaming|kitchen|home)$/.test(brand)) {
      const corroborators = new Set<string>();
      for (const hit of result.pages ?? []) {
        const site=checkPageUrl(hit.url,{});
        if (!site || !tokens(hit.title).join(" ").includes(brand+" "+family)) continue;
        const labels=site.hostname.split(".");
        const suffix=labels.at(-1)?.length===2 && /^(?:com|co|org|net)$/.test(labels.at(-2)??"") ? 3 : 2;
        corroborators.add(labels.slice(-suffix).join("."));
      }
      if(corroborators.size>=2)hosts.add(brand+".com");
    }
  }
  return [...hosts].sort((a,b)=>Number(b.endsWith(".com"))-Number(a.endsWith(".com"))).slice(0,2);
}
