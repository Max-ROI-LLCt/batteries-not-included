import buyerEvidence from "./technical-delivery.json";
import walletSupport from "./wallet-support.json";
import {contractSignature} from "./contract-signature";
import {offerPreview} from "./offer-preview";
import { publishedOffers } from "./public-offers";
import {acceptingOffers,offerInstructions} from "./availability";
import {offerContracts} from "./offer-contract";
import {admitted,finalizedDelivery,finalizedOffer} from "./finalized-checkout";
import {inspectAuthorization,inspectPayload,WalletVerificationUnavailable} from "./quote-payment";
import {offerTerms,gatewayBound,selectedOffer,qualificationOpen,servicePolicy} from "./offers";
import {DurableObject,WorkerEntrypoint} from "cloudflare:workers";
import {publicImage} from "./image";
import {Orders,policy,json} from "./orders";
import {coverage,instructions,manifest,registry,rpc} from "./contract";
import {ORIGIN,PREFIX,sha,verifyPayment,purchaseEnabled,type GatewayAuthorization} from "./payment";
import policies from "./policies.json";
import sourceLock from "./source-lock.json";
import publicEvidence from "./public/evidence/manifest.json";
interface Bindings {DEPLOYED_SOURCE_SHA?:string;QUOTE_RENEWAL_CHECK?:string;FINALIZED_OFFERS?:string;CONTROLLED_BUYERS?:string;SETTLEMENT_MODE?:string;QUALIFICATION_OWNER_SHA256?:string;ENABLED_PAID_OFFERS?:string;GATEWAY_BOUND_OFFERS?:string;RELEASE?:{id:string};ASSETS?:Fetcher;ORDERS:DurableObjectNamespace<ReadinessOrders>;COMMERCIAL_ENABLED?:string;QUALIFICATION_JOB_ID?:string;EXTRA_CHECKOUT?:string;QUALIFICATION_OFFER?:string;EXTRA_JOB_ID?:string;HUMAN_ENABLED?:string;DELEGATION_PILOT_SECRET?:string;PUBLIC_DELEGATION?:string;PILOT_HUMAN?:{respond(chat:string,text:string):Promise<string>;revoke(chat:string):Promise<void>}}
export class ReadinessOrders extends DurableObject<Bindings>{
 private orders=new Orders(this.ctx.storage,this.env as unknown as Record<string,string|undefined>);
 async execute(action:string,owner:string,data:unknown,auth?:GatewayAuthorization){
  // Install a wake-up before any operation that can create a durable order or watch.
  if(["preflight","new-order","submission-intent","delegate","research"].includes(action) || auth)await this.wake(Date.now()+30000);
  const execution=this.orders.execute(action,owner,data,auth);
  if(action==="recover-research" || auth)this.ctx.waitUntil(execution.then(()=>{}));
  const answer=await execution;
  if((action==="preflight" || action==="new-order") && this.env.SETTLEMENT_MODE==="finalized-base-v1" && answer.ok){
   const q=await answer.clone().json() as {id:string;purchasable?:boolean;status?:string};
   if(q.purchasable){
    if(q.status!=="offer_quote")return json({...q,purchasable:false,action:"Include offer and payer to prepare a nonce-bound quote."});
    try{await this.orders.arm(q.id);}catch(e){const reason=e instanceof Error && /^[a-z_]{1,60}$/.test(e.message)?e.message:"read_unavailable";return json({error:"settlement_observer_unavailable",reason},503);}
   }
  }
  if(auth && this.orders.nextWatch()!==null)await this.wake(Date.now()+100);
  if(action==="delegate" && this.orders.pendingResearch())await this.wake(Date.now());
  return answer;
 }
 // Deployment-scoped maintenance can only run ordinary free preflight on the
 // preconfigured scopes. Return timing and state, never order ids, nonces or results.
 async checkRenewal(offer:string,apply:boolean){
  const config=JSON.parse(this.env.QUOTE_RENEWAL_CHECK??"null");
  if(!config || Date.now()>=config.until || !Object.hasOwn(config.scopes,offer))return json({error:"unavailable"},404);
  const {payer,owners,scopes}=config,owner=owners[offer],scope=scopes[offer];
  if(scope.offer!==offer || !admitted(this.env,offer,owner,payer))return json({error:"unavailable"},404);
  const before=this.orders.reservation(owner);
  if(!apply)return json({offer,before,admitted:true});
  const answer=await this.execute("preflight",owner,{...scope,payer});
  const q=await answer.json() as {purchasable?:boolean;eligible?:boolean;expiresAt?:number;status?:string;error?:string;reason?:string};
  return json({offer,before,admitted:true,eligible:q.eligible,purchasable:q.purchasable,expiresAt:q.expiresAt,status:q.status,error:q.error,reason:q.reason},answer.status);
 }
 async holdRejected(owner:string,id:string,offer:string,reason:string,contextDigest:string){
  const held=this.orders.holdSubmission(owner,id,offer,reason,contextDigest);
  if(held)await this.wake(Date.now()+100);
 }
 private async wake(at:number){const current=await this.ctx.storage.getAlarm();if(current===null || current>at)await this.ctx.storage.setAlarm(at);}
 override async alarm(){
   await this.ctx.storage.setAlarm(Date.now()+30000);
   this.orders.clean();
   await this.orders.advanceSettlement();
   await this.orders.advanceResearch();
   const row=this.ctx.storage.sql.exec("SELECT min(expires) AS expiry FROM (SELECT expires FROM orders WHERE expires>? UNION ALL SELECT expires FROM research WHERE expires>?)",Date.now(),Date.now()).one();
   const times=[row.expiry,this.orders.nextWatch(),this.orders.pendingResearch()?Date.now():null].filter((v):v is number=>typeof v==="number");
   // An execute request can interleave while an RPC read is pending. Recompute from durable rows here.
   if(times.length)await this.ctx.storage.setAlarm(Math.max(Date.now()+100,Math.min(...times)));
   else await this.ctx.storage.deleteAlarm();
 }
 qualifiedOffers():string[]{return this.orders.qualifiedOffers().map(row=>row.id);}
 totals(){return this.orders.publicTotals();}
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
async function publicSettlementEvidence(env: Bindings) {
 const totals = await env.ORDERS.getByName("v1").totals();
 const technicalQualifications = totals.technicalQualifications.map(record => {
   const proof = buyerEvidence.qualifications.find(entry => entry.offer === record.offer && entry.transaction === record.transaction);
   return proof ? {...record, verifiedDelivery: proof} : record;
 });
 return {...totals, technicalQualifications};
}
export default {async fetch(req:Request,env:Bindings){
 const u=new URL(req.url);
 // The settlement watcher and the per-offer verified gateway transport have separate release gates.
 const hasSettlementWatcher=env.SETTLEMENT_MODE==="finalized-base-v1";
 const sale=hasSettlementWatcher?acceptingOffers(env):[];
 if(env.FINALIZED_OFFERS && hasSettlementWatcher){
  const qualified=await env.ORDERS.getByName("v1").qualifiedOffers();
  for(const id of qualified)if(finalizedOffer(env,id))sale.push({...offerTerms(id),policy:servicePolicy(id),proofUrl:ORIGIN+PREFIX+"/settlement-summary"});
 }
 const discover=sale.length?{...manifest,accepting:sale}:manifest;
 if(u.origin===ORIGIN && !u.search && ["GET","HEAD"].includes(req.method)){
   if(["/readiness/buyer/r10.zip","/readiness/buyer/r10-smart.zip","/readiness/buyer/r10-smart-reviewed.zip","/readiness/buyer/r10-native.zip","/readiness/buyer/wallet-verifier-native.mjs","/readiness/buyer/wallet-verifier.mjs","/readiness/buyer/wallet-verifier-reviewed.mjs"].includes(u.pathname) && env.ASSETS)return env.ASSETS.fetch(req);
   if(u.pathname==="/.well-known/mcp.json")return json(discover);
   if(u.pathname==="/evidence/current.json" || u.pathname==="/readiness/release-index.json")return Response.redirect("https://batteries.kinganlogic.com/release-index.json",302);
   if(u.pathname==="/evidence/qualified-delivery.json")return req.method==="HEAD"?new Response(null,{headers:json(buyerEvidence).headers}):json(buyerEvidence);
   if(u.pathname==="/evidence/manifest.json"){
     // Serve the exact deployment's reviewed file hashes even while static assets propagate.
     const body=req.method==="HEAD"?null:JSON.stringify(publicEvidence,null,2)+"\n";
     return new Response(body,{headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-cache",
       "x-content-type-options":"nosniff","referrer-policy":"no-referrer"}});
   }
   if((u.pathname==="/evidence" || u.pathname.startsWith("/evidence/")) && env.ASSETS){
     // Keep the original HTML verifiable even when the public edge decorates browser pages.
     const page = u.pathname === "/evidence/index.html" ? "/evidence/" :
       u.pathname === "/evidence/investigations.html" ? "/evidence/investigations" : undefined;
     const exact = page && (req.headers.get("accept") ?? "").split(",").some(type => type.trim() === "application/octet-stream");
     const asset = await env.ASSETS.fetch(exact ? new Request(new URL(page, u), req) : req);
     const headers = new Headers(asset.headers);
     if (page) headers.append("vary", "Accept");
     if (exact && asset.ok) {
       headers.set("content-type", "application/octet-stream");
       headers.set("content-disposition", 'attachment; filename="' + u.pathname.split("/").pop() + '"');
       headers.set("cache-control", "no-store, no-transform");
     }
     headers.set("content-security-policy","default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'");
     if(["/evidence/","/evidence/index.html","/evidence/proof-index.json"].includes(u.pathname))headers.set("Link",'<https://batteries.kinganlogic.com/release-index.json>; rel="service-meta", <https://batteries.kinganlogic.com/evidence/qualified-delivery.json>; rel="related", <https://batteries.kinganlogic.com/readiness/settlement-summary>; rel="related"');
     headers.set("referrer-policy","no-referrer");headers.set("x-content-type-options","nosniff");return new Response(asset.body,{headers,status:asset.status});
   }
 }
 if(u.origin!==ORIGIN || !u.pathname.startsWith(PREFIX+"/") || u.search || u.hash || (req.headers.get("origin") && req.headers.get("origin")!==ORIGIN))return json({error:"unknown_origin"},404);
 const path=u.pathname.slice(PREFIX.length);
 if(req.method==="GET" || req.method==="HEAD"){
  if(path==="/settlement-summary"){const data=await publicSettlementEvidence(env);return req.method==="HEAD"?new Response(null,{headers:json(data).headers}):json(data);}
  const planMode=hasSettlementWatcher && gatewayBound(env.GATEWAY_BOUND_OFFERS,"plan")?env.COMMERCIAL_ENABLED:"0";
  const known:Record<string,unknown>={"/delivery-evidence":buyerEvidence,"/.well-known/mcp.json":discover,"/.well-known/mcp-server.json":registry,"/openapi.json":offerContracts(sale),"/buyer/signatures.json":walletSupport,"/pricing":{walletAuthorization:walletSupport,...coverage,offers:publishedOffers(planMode,sale),checkoutEnabled:planMode==="1" || sale.length>0,qualificationOnly:planMode==="qualification" || (!!env.CONTROLLED_BUYERS && sale.length===0),controlledDelivery:env.FINALIZED_OFFERS?finalizedDelivery:null,controlledCheckoutEnabled:!!env.CONTROLLED_BUYERS && !!env.FINALIZED_OFFERS,controlledOffers:(env.FINALIZED_OFFERS??"").split(",").filter(id=>finalizedOffer(env,id))},"/legal":policies,"/version":{version:registry.version,service:registry.name,sourceSha256:sourceLock.sha256,sourceCommit:env.DEPLOYED_SOURCE_SHA??null,workerVersionId:env.RELEASE?.id??null}};
  if(path==="/llms.txt")return new Response(req.method==="HEAD"?null:instructions+offerInstructions(sale),{headers:{"content-type":"text/plain; charset=utf-8"}});
  if(Object.hasOwn(known,path)){
    const response=json(known[path]);
    return req.method==="HEAD"?new Response(null,{headers:response.headers}):response;
  }
 }
 if(req.method!=="POST")return json({error:"method"},405);
 if(path==="/api/v1/identify-image"){const r=await publicImage(req);return json(r.value,r.status);}
 const offer=selectedOffer(req.url,req.method);
 // An unconfigured route has the same public behavior as an unknown path.
 if(offer && offer!=="plan" && !finalizedOffer(env,offer) && !sale.some(row=>row.id===offer) && env.EXTRA_CHECKOUT!=="qualification")return json({error:"unknown_path"},404);
 let value:Record<string,any>;try{value=await body(req);}catch{return json({error:"invalid_json_or_size"},400);}
 if(path==="/ops/quote-renewal"){
  const config=JSON.parse(env.QUOTE_RENEWAL_CHECK??"null");
  const capability=/^Bearer ([0-9a-f]{64})$/.exec(req.headers.get("authorization")??"")?.[1];
  if(!config || !(Date.now()<config.until) || !capability || await sha(capability)!==config.tokenSha256 ||
     typeof value.offer!=="string" || typeof value.apply!=="boolean")return json({error:"unknown_path"},404);
  if(value.offer==="historical_wallet" && value.apply===false){
   const v=value.historical;
   if(!v || typeof v.signature!=="string" || v.signature.length!==450 || !/^0x[a-f0-9]{64}$/i.test(v.digest))return json({error:"invalid_historical_fixture"},400);
   try{return json({verified:await contractSignature(config.payer,v.digest,v.signature)});}catch(e){return json({error:"historical_state_unavailable",reason:e instanceof Error?e.message:"unavailable"},503);}
  }
  return env.ORDERS.getByName("v1").checkRenewal(value.offer,value.apply);
 }
 if(path==="/mcp"){
   const includeEvidence=value.method==="tools/call" && (value.params as {name?:string}|undefined)?.name==="readiness_coverage";
   return rpc(value,sale,includeEvidence?await publicSettlementEvidence(env):undefined);
 }
 const action=offer??/^\/api\/v1\/(delegate|research|recover-research|preflight|new-order|submission-intent|status|result|delivery-observation|clarify|share-result|shared-result)$/.exec(path)?.[1];if(!action)return json({error:"unknown_path"},404);
 const bearer=/^Bearer ([0-9a-f]{64})$/.exec(req.headers.get("authorization")??"")?.[1];if(!bearer)return json({error:"purchase_scoped_key_required"},401);
 const owner=await sha(bearer);
 if(action==="preflight" && !admitted(env,value.offer,owner,value.payer) && value.offer && value.offer!=="plan" && !sale.some(row=>row.id===value.offer) &&
    !(env.EXTRA_CHECKOUT==="qualification" && env.QUALIFICATION_OFFER===value.offer && env.QUALIFICATION_OWNER_SHA256===await sha(bearer))){
   const preview=offerPreview(value,Date.now());if(preview)return json(preview.body,preview.code);
 }
 if(action==="delegate" && env.PUBLIC_DELEGATION!=="1"){
   const pilot=env.DELEGATION_PILOT_SECRET;
   if(!pilot || pilot.length<32)return json({error:"pilot_closed"},503);
   if(req.headers.get("bni-pilot")!==pilot)return json({error:"pilot_authorization_required"},403);
 }
 if(action==="clarify" && env.HUMAN_ENABLED!=="1")return json({error:"clarification_unavailable"},503);
 let authorization:GatewayAuthorization|undefined;
 if(offer && offer!=="plan"){
   if(!finalizedOffer(env,offer) && !sale.some(row=>row.id===offer) && !qualificationOpen(env.EXTRA_CHECKOUT,env.QUALIFICATION_OFFER,env.EXTRA_JOB_ID,offer,value.id))return json({error:"checkout_disabled"},503);
   if(req.headers.get("bni-policy")!==servicePolicy(offer))return json({error:"terms_acceptance_required"},428);
   try{authorization=await verifyPayment(req,undefined,offer);}catch{return json({error:"signing_keys_unavailable"},503);}
   if(!authorization)return json({error:"gateway_authorization_required"},402);
   if(finalizedOffer(env,offer)){
    if(Object.keys(value).length!==2 || !Object.hasOwn(value,"id"))return json({error:"job_and_order_authorization_required"},400);
    if(typeof value.id!=="string")return json({error:"invalid_job"},400);
    try{authorization.buyer=await inspectPayload(value.orderAuthorization,offer);}
    catch(e){
     if(!(e instanceof WalletVerificationUnavailable))throw e;
     await env.ORDERS.getByName("v1").holdRejected(owner,value.id,offer,"wallet_state_read_unavailable",authorization.authorization);
     return json({error:"wallet_verification_unavailable",action:"use_free_status_and_result"},503);
    }
    if(!authorization.buyer){
     await env.ORDERS.getByName("v1").holdRejected(owner,value.id,offer,"order_authorization_rejected",authorization.authorization);
     return json({error:"scoped_buyer_authorization_required",action:"use_free_status_and_result"},403);
    }
    authorization.applicationPayloadSha256=await sha(String(value.orderAuthorization));
    value={id:value.id}; // Only derived, validated fields cross the storage boundary.
   }else {
    try{authorization.buyer=await inspectAuthorization(req,offer);}catch{return json({error:"wallet_verification_unavailable",action:"use_free_status_and_result"},503);}
   }
   if(!authorization.buyer)return json({error:"scoped_buyer_authorization_required"},403);
   if(!hasSettlementWatcher && (!authorization.verifiedBuyerCommitment || authorization.verifiedBuyerCommitment!==authorization.buyer.commitment))
     return json({error:"gateway_authorization_binding_unavailable"},503);
 }
 if(action==="plan"){
   if(!hasSettlementWatcher)return json({error:"automatic_settlement_required"},503);
   if(!gatewayBound(env.GATEWAY_BOUND_OFFERS,"plan") || !purchaseEnabled(env.COMMERCIAL_ENABLED,env.QUALIFICATION_JOB_ID,value.id))return json({error:"checkout_disabled"},503);
   if(req.headers.get("bni-policy")!==(hasSettlementWatcher?servicePolicy("plan"):policy))return json({error:"terms_acceptance_required"},428);
   try{authorization=await verifyPayment(req);}catch{return json({error:"signing_keys_unavailable"},503);}
   if(!authorization)return json({error:"gateway_authorization_required"},402);
   if(hasSettlementWatcher){
    try{authorization.buyer=await inspectAuthorization(req,"plan");}catch{return json({error:"wallet_verification_unavailable",action:"use_free_status_and_result"},503);}
    if(!authorization.buyer)return json({error:"scoped_buyer_authorization_required"},403);
   }
   const commitment=req.headers.get("BNI-Authorization-Commitment");
   if(!hasSettlementWatcher && (commitment!==null || env.COMMERCIAL_ENABLED==="qualification")){
    if(!commitment || !/^[a-f0-9]{64}$/.test(commitment))return json({error:"buyer_commitment_required"},428);
    authorization.buyerCommitment=commitment;
   }
 }
 const orders=env.ORDERS.getByName("v1");
 const response=await orders.execute(action,owner,value,authorization);
 if(authorization && finalizedOffer(env,offer) && typeof value.id==="string" && response.status>=400)
  await orders.holdRejected(owner,value.id,offer,"gateway_submission_not_fulfilled",authorization.authorization);
 if(!hasSettlementWatcher && (action==="preflight" || action==="status") && response.ok){
   const projection=await response.clone().json() as {offer?:string;terms?:{id?:string};purchasable?:boolean};
   if(projection.purchasable)
     return json({...projection,purchasable:false});
 }
 return response;
}};
