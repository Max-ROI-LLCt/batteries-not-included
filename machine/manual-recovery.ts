import {manufacturerManual} from "../src/luxor/public-manual";
import {confirmedNative,type NativeReceipt} from "../src/luxor/native";
import {fetchDocument} from "../src/lookup/page";
import {verifyNativePages,type PageWitness} from "../src/lookup/verified-native-pages";
import {verifyLargePages,inlineBytes} from "../src/lookup/large-native-pages";
import {nativeFinding} from "../src/lookup/native-finding";
import type {LookupFinding} from "../src/core";
import {researchTarget} from "./research";

type Recovery = {id:string;publisher:string;document:string;edition:string;model:string};
export type RelayReceipt=NativeReceipt & {independent?:PageWitness; acquisition?:{reason:string; status?:number|null; sessionCreated:false}};
export type ManualRelay={readPublicManual(source:string):Promise<RelayReceipt>};
export function manualRequest(value:Record<string,unknown>):Recovery|undefined {
  if(Object.keys(value).length!==5 || !["id","publisher","document","edition","model"].every(k=>typeof value[k]==="string"))return;
  const x=value as Recovery, target=researchTarget(x.publisher), doc=manufacturerManual(x.document);
  if(!target || !doc || (target.model && target.model.toLowerCase()!==x.model.toLowerCase()) || new URL(target.url).origin!==doc.origin || !/^[a-zA-Z0-9][a-zA-Z0-9 &'().:+-]{2,89}$/.test(x.edition) ||
     !/^[a-z0-9-]{2,24}$/i.test(x.model) || !/\d/.test(x.model) || !/^[a-z0-9-]{36}$/.test(x.id))return;
  return {id:x.id,publisher:target.url,document:doc.href,edition:x.edition,model:x.model};
}
export async function publisherLinksDocument(x:Recovery,read:typeof fetch=fetch) {
  const page=await fetchDocument(x.publisher,{maxBytes:2_000_000,maxRedirects:0,timeoutMs:5500},read);
  if(!page.ok || page.contentType!=="text/html")return false;
  let linked=false;
  const inspect=new HTMLRewriter().on("a[href]",{element(element){
    let href=element.getAttribute("href");
    if(!href || href.length>600)return;
    if(new URL(x.publisher).origin==="https://service.mattel.com"){
      // Mattel embeds a literal library path in this control. Extract only that path.
      const popup=/^javascript:openpopup\('(\/instruction_sheets\/[a-z0-9_.-]+\.pdf)'\)$/i.exec(href);
      if(popup)href=popup[1]!;
    }
    try{if(new URL(href,page.finalUrl).href===x.document)linked=true;}catch{/* Invalid link. */}
  }});
  const markup=new TextDecoder().decode(page.bytes).replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi,"");
  await inspect.transform(new Response(markup,{headers:{"content-type":"text/html"}})).arrayBuffer();
  return linked;
}
export async function verifiedManual(x:Recovery,relay:ManualRelay) {
  const receipt=await relay.readPublicManual(x.document);
  if (receipt?.ok === false && receipt.url === x.document && receipt.stage === "acquisition" &&
      receipt.acquisition?.sessionCreated === false && !receipt.sessionId) {
    const status=receipt.acquisition.status;
    const reason=status===429?"publisher_rate_limited":status===403?"publisher_declined":"publisher_document_unavailable";
    const retryable=receipt.acquisition.reason==="timeout" || receipt.acquisition.reason==="network" || (typeof status==="number" && status>=500);
    return {acquisitionError:reason,retryable} as const;
  }
  const reading=await confirmedNative(receipt,x.document);
  if(!reading)return;
  const confirmed=reading.bytes>inlineBytes ? await verifyLargePages(x.document,reading,receipt.independent) : await verifyNativePages(x.document,reading);
  if(!confirmed)return;
  const items:LookupFinding[]=[];
  for(let f=nativeFinding(x.edition,x.model,x.edition,x.document,confirmed);f;f=f.supplement??undefined)
    items.push({...f,supplement:undefined,canonicalName:x.edition,verifiedDocumentModel:x.model});
  if(!items.length)return;
  return {items,evidence:{source:x.document,documentSha256:reading.sha256,bytes:reading.bytes,pages:reading.pageCount,verifiedFinding:true,closed:true,
    method:"Independent PDF page and publisher byte verification",ms:receipt.elapsedMs??null}};
}
