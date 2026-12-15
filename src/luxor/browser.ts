// Browser recovery accepts a public discovery URL. Images, conversation and
// household state never enter the executor protocol.
import { checkPageUrl } from "../lookup/page";
import type { DiscoveredPage, ReferenceImage } from "../lookup/web-search";
import { checkAccess } from "./access";
import { postToExecutor } from "./remote";

export function publicBrowserUrl(raw: string, allowedHosts: readonly string[]): URL | null {
  const url = checkPageUrl(raw, {});
  if (!url || !allowedHosts.includes(url.hostname) || url.port || url.search || url.hash ||
      !/^\/[a-z\d/_~.-]{2,350}$/i.test(url.pathname) ||
      /\/(?:account|login|logout|checkout|cart|order|profile|api|admin|auth|private|token)(?:\/|$)/i.test(url.pathname)) return null;
  return url;
}
export function publicModel(value:unknown): value is string {
  return typeof value==="string" && /^(?=[a-z0-9.-]*[0-9])[a-z0-9][a-z0-9.-]{1,39}$/i.test(value);
}
export interface ModelSelection {model:string;heading:string;text:string}
export interface RenderedPage extends DiscoveredPage {selection?:ModelSelection;images?:ReferenceImage[];record?:{name:string;brand:string;sku:string}}
export interface BrowserPage extends RenderedPage { url: string; title: string; markdown: string; sha256: string;recordSha256?:string;selectionSha256?:string }
export interface BrowserReceipt {
  ok: boolean; stage: string; closed: boolean; pages: BrowserPage[];
  sessionId?: string; elapsedMs?: number;
}
export interface PublisherBrowser {
  allows(url: string): boolean;
  recover(url: string, model?:string): Promise<RenderedPage[]>;
}
export async function verifiedBrowserPages(result: BrowserReceipt, requested: string, model?:string): Promise<RenderedPage[]> {
  if (!result?.ok || result.closed !== true) return [];
  return checkedBrowserPages(result.pages, requested, model);
}
export async function checkedBrowserPages(pages: BrowserPage[], requested: string, model?:string): Promise<RenderedPage[]> {
  if (!Array.isArray(pages) || !pages.length || pages.length > 2 || pages[0]?.url !== requested) return [];
  const host = new URL(requested).hostname;
  const admitted: RenderedPage[] = [];
  for (const p of pages) {
    if (!p || !publicBrowserUrl(p.url, [host]) || typeof p.title !== "string" || p.title.length > 220 ||
        typeof p.markdown !== "string" || p.markdown.length > 19000 || !p.markdown.trim()) return [];
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(p.markdown)));
    if ([...hash].map(x => x.toString(16).padStart(2, "0")).join("") !== p.sha256) return [];
    const images = Array.isArray(p.images) ? p.images.slice(0,3).filter(i=>i && i.page===p.url &&
      typeof i.caption==="string" && i.caption.length<=200 && publicBrowserUrl(i.url,[host])) : [];
    const record=p.record;
    let verifiedRecord:RenderedPage["record"];
    if(record && typeof record.name==="string" && record.name.length<=150 && typeof record.brand==="string" &&
       record.brand.length<=70 && typeof record.sku==="string" && /^[a-z0-9._-]{2,64}$/i.test(record.sku)){
      const bytes=new TextEncoder().encode(JSON.stringify([p.url,p.sha256,record.name,record.brand,record.sku]));
      const sum=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
      if([...sum].map(x=>x.toString(16).padStart(2,"0")).join("")===p.recordSha256)verifiedRecord=record;
    }
    let selection: ModelSelection | undefined;
    const picked=p.selection;
    if(picked && publicModel(model) && picked.model===model && typeof picked.heading==="string" &&
        picked.heading.length<=150 && picked.heading.toUpperCase().match(/[A-Z0-9.-]+/g)?.includes(model.toUpperCase()) &&
        typeof picked.text==="string" && picked.text.length<=3500 && !/[<>]/.test(picked.text)){
      const bytes=new TextEncoder().encode(JSON.stringify([p.url,p.sha256,model,picked.heading,picked.text]));
      const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
      if([...digest].map(x=>x.toString(16).padStart(2,"0")).join("")===p.selectionSha256)selection=picked;
    }
    admitted.push({...(selection?{selection}:{}),url:p.url,title:p.title,markdown:p.markdown,images,...(verifiedRecord?{record:verifiedRecord}:{})});
  }
  return admitted.length === pages.length ? admitted : [];
}
export function configuredPublisherBrowser(env: Record<string,string|undefined>, reserve:()=>Promise<boolean>): PublisherBrowser | undefined {
  if (env.BROWSER_RECOVERY !== "1" || !env.CHECK_EXECUTOR_URL || !checkAccess(env)) return;
  const hosts = (env.BROWSER_RECOVERY_HOSTS ?? "").split(",").map(h=>h.trim().toLowerCase()).filter(Boolean);
  if (!hosts.length) return;
  return {
    allows: raw => !!publicBrowserUrl(raw, hosts),
    async recover(raw,model) {
      if (!publicBrowserUrl(raw, hosts) || !await reserve()) return [];
      const value = await postToExecutor(JSON.stringify({v:2,kind:"publisher_browser",url:raw,...(publicModel(model)?{model}:{})}),{
        url: env.CHECK_EXECUTOR_URL!, secret: env.CHECK_EXEC_SECRET!, timeoutMs: 48000,
        aws: env.CHECK_AWS_KEY_ID && env.CHECK_AWS_SECRET ? {accessKeyId:env.CHECK_AWS_KEY_ID,secretAccessKey:env.CHECK_AWS_SECRET} : undefined,
      });
      return verifiedBrowserPages(value as BrowserReceipt, raw, model);
    }
  };
}
