// The signed native route accepts a public source, never an attachment, query or
// household record. Evidence stays unusable until the session has terminated.
import {checkPageUrl} from "../lookup/page";
import {checkAccess} from "./access";
import {postToExecutor} from "./remote";
export interface NativePassage {facet:string;page:number;method:"text"|"ocr";text:string}
export interface NativeReading {
  sha256:string;bytes:number;pageCount:number;cover:string;coverMethod:"text"|"ocr";
  passages:NativePassage[];
}
export interface NativeReceipt {ok:boolean;closed:boolean;stage:string;url:string;reading?:NativeReading;digest?:string;elapsedMs?:number;sessionId?:string}
export interface NativeDocuments {allows(url:string):boolean;recover(url:string):Promise<NativeReading|undefined>}

export function publicDocument(raw:string,hosts:readonly string[]) {
  const u=checkPageUrl(raw,{});
  if(!u || !hosts.includes(u.hostname) || u.hash || u.port)return;
  // A publisher may link its public Drive viewer. Only the file ID is carried
  // across; no arbitrary viewer parameters, export URL or user token can enter.
  if(u.hostname==="drive.google.com"){
    const id=/^\/file\/d\/([A-Za-z0-9_-]{12,100})\/view\/?$/.exec(u.pathname)?.[1];
    if(id && (!u.search || /^\?usp=(?:sharing|drivesdk)$/.test(u.search)))
      return new URL("https://drive.usercontent.google.com/download?id="+id+"&export=download&confirm=t");
    return;
  }
  if(!u.search && /^\/[a-z0-9_./%~-]{2,440}\.pdf$/i.test(u.pathname) &&
      !/%(?!20)|\/(?:private|user|users|account|admin|profile|token|auth)\//i.test(u.pathname))return u;
}
export function validNativeReading(v:NativeReading|undefined):v is NativeReading {
  return !!v && /^[a-f0-9]{64}$/.test(v.sha256) && Number.isInteger(v.bytes) && v.bytes>0 && v.bytes<=96*1024**2 &&
    Number.isInteger(v.pageCount) && v.pageCount>0 && v.pageCount<=800 && typeof v.cover==="string" && v.cover.length<=2600 &&
    ["text","ocr"].includes(v.coverMethod) && Array.isArray(v.passages) && v.passages.length<=8 &&
    v.passages.every(p=>p && Number.isInteger(p.page) && p.page>0 && p.page<=v.pageCount && ["text","ocr"].includes(p.method) &&
      ["extra","box","power","prepare","charging","setup"].includes(p.facet) && typeof p.text==="string" && p.text.length<=900);
}
export async function evidenceDigest(url:string,v:NativeReading){
  const payload=[url,v.sha256,v.bytes,v.pageCount,v.coverMethod,v.cover,v.passages.map(p=>[p.page,p.method,p.facet,p.text])];
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(payload)))),v=>v.toString(16).padStart(2,"0")).join("");
}
export async function confirmedNative(result:NativeReceipt|null,url:string){
  if(result?.ok && result.closed===true && result.stage==="read" && result.url===url && validNativeReading(result.reading) &&
     await evidenceDigest(url,result.reading)===result.digest)return result.reading;
}
export function configuredNativeDocuments(env:Record<string,string|undefined>,reserve:()=>Promise<boolean>):NativeDocuments|undefined {
  if(env.NATIVE_RECOVERY!=="1" || !env.CHECK_EXECUTOR_URL || !checkAccess(env))return;
  const hosts=(env.NATIVE_RECOVERY_HOSTS??"").split(",").map(h=>h.toLowerCase().trim()).filter(Boolean);
  return {allows:url=>!!publicDocument(url,hosts),async recover(url){
    if(!publicDocument(url,hosts) || !await reserve())return;
    const body=JSON.stringify({v:2,kind:"native_document",url});
    const r=await postToExecutor(body,{url:env.CHECK_EXECUTOR_URL!,secret:env.CHECK_EXEC_SECRET!,timeoutMs:48000,
      aws:env.CHECK_AWS_KEY_ID && env.CHECK_AWS_SECRET?{accessKeyId:env.CHECK_AWS_KEY_ID,secretAccessKey:env.CHECK_AWS_SECRET}:undefined});
    return confirmedNative(r as NativeReceipt,url);
  }};
}
