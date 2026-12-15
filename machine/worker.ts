import {offerPreview} from "./offer-preview";
import { publishedOffers } from "./public-offers";
import {DurableObject,WorkerEntrypoint} from "cloudflare:workers";
import {publicImage} from "./image";
import {Orders,policy,json} from "./orders";
import {coverage,instructions,manifest,openapi,registry,rpc} from "./contract";
import {ORIGIN,PREFIX,sha,verifyPayment,purchaseEnabled,type GatewayAuthorization} from "./payment";
import policies from "./policies.json";
import sourceLock from "./source-lock.json";
import publicEvidence from "./public/evidence/manifest.json";
interface Bindings {RELEASE?:{id:string};ASSETS?:Fetcher;ORDERS:DurableObjectNamespace<ReadinessOrders>;COMMERCIAL_ENABLED?:string;QUALIFICATION_JOB_ID?:string;HUMAN_ENABLED?:string;DELEGATION_PILOT_SECRET?:string;PUBLIC_DELEGATION?:string;PILOT_HUMAN?:{respond(chat:string,text:string):Promise<string>;revoke(chat:string):Promise<void>}}
export class ReadinessOrders extends DurableObject<Bindings>{
 private orders=new Orders(this.ctx.storage,this.env as unknown as Record<string,string|undefined>);
 async execute(action:string,owner:string,data:unknown,auth?:GatewayAuthorization){
  const answer=await this.orders.execute(action,owner,data,auth);
  if(action==="delegate" && this.orders.pendingResearch())await this.ctx.storage.setAlarm(Date.now());
  else if((action==="preflight" || action==="research" || action==="delegate") && await this.ctx.storage.getAlarm()===null)await this.ctx.storage.setAlarm(Date.now()+900000);
  return answer;
 }
 override async alarm(){
   this.orders.clean();
   await this.orders.advanceResearch();
   if(this.orders.pendingResearch())await this.ctx.storage.setAlarm(Date.now());
   else{
     const r=this.ctx.storage.sql.exec("SELECT min(expires) AS next FROM (SELECT expires FROM orders UNION ALL SELECT expires FROM research)").one();
     if(typeof r.next==="number")await this.ctx.storage.setAlarm(r.next);
   }
 }
 human(chat:string,text:string){return this.orders.human(chat,text);}
 revoke(chat:string){this.orders.revoke(chat);}
 reconcile(id:string,tx:string){this.orders.reconcile(id,tx);}
}
export class HumanBridge extends WorkerEntrypoint<Bindings>{
 respond(chat:string,text:string){if(this.env.HUMAN_ENABLED!=="1")return "Job clarification is currently closed.";
  if(this.env.PILOT_HUMAN && /^(?:SHARE|CONFIRM) p-/i.test(text))return this.env.PILOT_HUMAN.respond(chat,text);
  return this.env.ORDERS.getByName("v1").human(chat,text);}
 async revoke(chat:string){await Promise.all([this.env.ORDERS.getByName("v1").revoke(chat),this.env.PILOT_HUMAN?.revoke(chat)]);}
}
async function body(req:Request){
 if(!req.headers.get("content-type")?.startsWith("application/json"))throw Error();
 const reader=req.body?.getReader();if(!reader)throw Error();let total=0,data="";
 const decoder=new TextDecoder("utf-8",{fatal:true,ignoreBOM:false});
 for(;;){const r=await reader.read();if(r.done)break;total+=r.value.length;if(total>16384){await reader.cancel();throw Error();}data+=decoder.decode(r.value,{stream:true});}
 const parsed=JSON.parse(data+decoder.decode());if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw Error();
 return parsed;
}
export default {async fetch(req:Request,env:Bindings){
 const u=new URL(req.url);
 if(u.origin===ORIGIN && !u.search && ["GET","HEAD"].includes(req.method)){
   if(u.pathname==="/.well-known/mcp.json")return json(manifest);
   if(u.pathname==="/evidence/manifest.json"){
     // Serve the exact deployment's reviewed file hashes even while static assets propagate.
     const body=req.method==="HEAD"?null:JSON.stringify(publicEvidence,null,2)+"\n";
     return new Response(body,{headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-cache",
       "x-content-type-options":"nosniff","referrer-policy":"no-referrer"}});
   }
   if((u.pathname==="/evidence" || u.pathname.startsWith("/evidence/")) && env.ASSETS){
     const asset=await env.ASSETS.fetch(req);const headers=new Headers(asset.headers);
     headers.set("content-security-policy","default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'");
     headers.set("referrer-policy","no-referrer");headers.set("x-content-type-options","nosniff");return new Response(asset.body,{headers,status:asset.status});
   }
 }
 if(u.origin!==ORIGIN || !u.pathname.startsWith(PREFIX+"/") || u.search || u.hash || (req.headers.get("origin") && req.headers.get("origin")!==ORIGIN))return json({error:"unknown_origin"},404);
 const path=u.pathname.slice(PREFIX.length);
 if(req.method==="GET" || req.method==="HEAD"){
  const known:Record<string,unknown>={"/.well-known/mcp.json":manifest,"/.well-known/mcp-server.json":registry,"/openapi.json":openapi,"/pricing":{...coverage,offers:publishedOffers(env.COMMERCIAL_ENABLED),checkoutEnabled:env.COMMERCIAL_ENABLED==="1",qualificationOnly:env.COMMERCIAL_ENABLED==="qualification"},"/legal":policies,"/version":{version:registry.version,service:registry.name,sourceSha256:sourceLock.sha256,workerVersionId:env.RELEASE?.id??null}};
  if(path==="/llms.txt")return new Response(req.method==="HEAD"?null:instructions,{headers:{"content-type":"text/plain; charset=utf-8"}});
  if(Object.hasOwn(known,path)){
    const response=json(known[path]);
    return req.method==="HEAD"?new Response(null,{headers:response.headers}):response;
  }
 }
 if(req.method!=="POST")return json({error:"method"},405);
 if(path==="/api/v1/identify-image"){const r=await publicImage(req);return json(r.value,r.status);}
 let value;try{value=await body(req);}catch{return json({error:"invalid_json_or_size"},400);}
 if(path==="/mcp")return rpc(value);
 const action=/^\/api\/v1\/(delegate|research|recover-research|preflight|plan|status|result|clarify|share-result|shared-result)$/.exec(path)?.[1];if(!action)return json({error:"unknown_path"},404);
 const bearer=/^Bearer ([0-9a-f]{64})$/.exec(req.headers.get("authorization")??"")?.[1];if(!bearer)return json({error:"purchase_scoped_key_required"},401);
 if(action==="preflight" && value.offer!==undefined){
   const preview=offerPreview(value,Date.now());
   if(preview)return json(preview.body,preview.code);
 }
 if(action==="delegate" && env.PUBLIC_DELEGATION!=="1"){
   const pilot=env.DELEGATION_PILOT_SECRET;
   if(!pilot || pilot.length<32)return json({error:"pilot_closed"},503);
   if(req.headers.get("bni-pilot")!==pilot)return json({error:"pilot_authorization_required"},403);
 }
 if(action==="clarify" && env.HUMAN_ENABLED!=="1")return json({error:"clarification_unavailable"},503);
 let authorization:GatewayAuthorization|undefined;
 if(action==="plan"){
   if(!purchaseEnabled(env.COMMERCIAL_ENABLED,env.QUALIFICATION_JOB_ID,value.id))return json({error:"checkout_disabled"},503);
   if(req.headers.get("bni-policy")!==policy)return json({error:"terms_acceptance_required"},428);
   try{authorization=await verifyPayment(req);}catch{return json({error:"signing_keys_unavailable"},503);}
   if(!authorization)return json({error:"gateway_authorization_required"},402);
   const commitment=req.headers.get("BNI-Authorization-Commitment");
   if(commitment!==null || env.COMMERCIAL_ENABLED==="qualification"){
    if(!commitment || !/^[a-f0-9]{64}$/.test(commitment))return json({error:"buyer_commitment_required"},428);
    authorization.buyerCommitment=commitment;
   }
 }
 return env.ORDERS.getByName("v1").execute(action,await sha(bearer),value,authorization);
}};
