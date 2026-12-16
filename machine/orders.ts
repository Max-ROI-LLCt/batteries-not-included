import buyerEvidence from "./technical-delivery.json";
import {unusedAfterExpiry,finalizedHead,scan,transientRpcError,type Watch} from "./settlement";
import {admitted,finalizedDelivery,finalizedOffer} from "./finalized-checkout";
import {acceptingOffers} from "./availability";
import {gatewayBound,canonicalScope,isOffer,offerTerms,qualificationOpen,servicePolicy,type Offer} from "./offers";
import {stageOffer} from "./fulfillment";
import {quoteNonce} from "./quote-payment";
import {manualRequest,publisherLinksDocument,verifiedManual,type ManualRelay} from "./manual-recovery";
import {nativeFinding} from "../src/lookup/native-finding";
import {confirmedNative,type NativeReceipt,configuredNativeDocuments} from "../src/luxor/native";
import {researchTarget,researchPage} from "./research";
import type {LookupFinding} from "../src/core";
import {assess,delegationView,identify,parseInput,reviewLifetimeMs,type PlanInput} from "./plan";
import {ATOMIC,PAID,sha,purchaseEnabled,type GatewayAuthorization} from "./payment";
import release from "./registry-server.json";
import sourceLock from "./source-lock.json";
import terms from "./policies.json";
export const policy=terms.version;
const ttl=86400000;
// Leave space for the application receipt and other columns below the documented 8 MB SQLite row limit.
const maxPreparedBytes=1024*1024;
const price={scheme:"exact",asset:"USDC",network:"eip155:8453",amount:ATOMIC};
const quotedTerms=JSON.stringify({policy,operation:PAID,price});
export const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{"cache-control":"no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff"}});
type RecordRow={id:string; owner:string; data:string; state:string; expires:number; receipt:string|null; delivery:string|null; settled:string|null; code:string|null; chat:string|null; field:string|null; answer:string|null};
export interface Rows {sql:SqlStorage;transactionSync<T>(fn:()=>T):T}
export class Orders {
 constructor(private db:Rows,private env:Record<string,string|undefined>={}){
  db.sql.exec("CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,owner TEXT NOT NULL UNIQUE,data TEXT NOT NULL,state TEXT NOT NULL,expires INTEGER NOT NULL,receipt TEXT,delivery TEXT,settled TEXT UNIQUE,code TEXT UNIQUE,chat TEXT,field TEXT,answer TEXT)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS research(owner TEXT PRIMARY KEY, url TEXT NOT NULL,result TEXT,expires INTEGER NOT NULL,recovery INTEGER NOT NULL DEFAULT 0)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS connections(job TEXT PRIMARY KEY,expires INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS shares(job TEXT PRIMARY KEY,digest TEXT NOT NULL UNIQUE,expires INTEGER NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS native_budget(day INTEGER PRIMARY KEY)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS qualification_observations(job TEXT PRIMARY KEY,original INTEGER NOT NULL DEFAULT 0,recovered INTEGER NOT NULL DEFAULT 0,publish INTEGER NOT NULL DEFAULT 0)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS public_settlements(tx TEXT PRIMARY KEY,record TEXT NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS settlement_counts(offer TEXT PRIMARY KEY,fulfilled INTEGER NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS payment_watch(job TEXT PRIMARY KEY,payer TEXT NOT NULL,nonce TEXT NOT NULL UNIQUE,amount TEXT NOT NULL,cursor INTEGER NOT NULL,quote_until INTEGER NOT NULL,due INTEGER,attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT,origin TEXT,proof TEXT,tx TEXT UNIQUE,observation TEXT)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS frozen_purchases(job TEXT PRIMARY KEY,quote TEXT NOT NULL,revision TEXT NOT NULL,commitment TEXT NOT NULL,owner TEXT NOT NULL,scope TEXT NOT NULL)");
  if(!db.sql.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recognized_sales'").toArray().length)db.transactionSync(()=>{
   db.sql.exec("CREATE TABLE recognized_sales(job TEXT PRIMARY KEY,tx TEXT NOT NULL UNIQUE)");
   // An earlier release counted these orders inside the original settlement transaction.
   db.sql.exec("INSERT INTO recognized_sales SELECT w.job,w.tx FROM payment_watch w JOIN orders o ON o.id=w.job WHERE w.proof IS NOT NULL AND w.tx IS NOT NULL AND o.state='delivered_at_origin'");
  });
  db.sql.exec("CREATE TABLE IF NOT EXISTS delivery_exceptions(job TEXT PRIMARY KEY,reason TEXT NOT NULL,recorded INTEGER NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS delivery_reads(job TEXT PRIMARY KEY,first TEXT NOT NULL,second TEXT NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS quote_anchor(slot INTEGER PRIMARY KEY CHECK(slot=1),height INTEGER NOT NULL,observed INTEGER NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS dispatch_intents(job TEXT PRIMARY KEY,payload_sha256 TEXT NOT NULL,valid_before INTEGER NOT NULL,recorded INTEGER NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS separate_orders(previous_job TEXT PRIMARY KEY,principal TEXT NOT NULL,storage_owner TEXT NOT NULL UNIQUE,request_id TEXT NOT NULL,created INTEGER NOT NULL)");
  db.sql.exec("CREATE INDEX IF NOT EXISTS separate_orders_principal ON separate_orders(principal,created)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS submission_holds(job TEXT PRIMARY KEY,kind TEXT NOT NULL,observed INTEGER NOT NULL,reference TEXT NOT NULL,unused TEXT)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS payment_intents(owner TEXT PRIMARY KEY,job TEXT NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS quote_renewals(job TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL,nonce TEXT NOT NULL,final_block TEXT NOT NULL,recorded INTEGER NOT NULL)");
  db.sql.exec("CREATE TABLE IF NOT EXISTS used(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
 }
 qualifiedOffers(){
  const rows=this.db.sql.exec("SELECT record FROM public_settlements").toArray();
  const seen=new Set<string>();
  return rows.flatMap(row=>{
   const e=JSON.parse(String(row.record));
   if(!finalizedOffer(this.env,e.offer) || seen.has(e.offer) || e.deliveryMode!==finalizedDelivery ||
     e.policy!==servicePolicy(e.offer) || e.amount!==offerTerms(e.offer).price.amount || e.finality!=="finalized")return [];
   seen.add(e.offer);
   return [{...offerTerms(e.offer),policy:e.policy,proofUrl:"https://batteries.kinganlogic.com/readiness/settlement-summary"}];
  });
 }
 publicTotals(){
   const rows=this.db.sql.exec("SELECT offer,fulfilled FROM settlement_counts WHERE fulfilled>=10 ORDER BY offer").toArray();
   const qualifications = this.db.sql.exec("SELECT record FROM public_settlements ORDER BY rowid DESC LIMIT 100").toArray().map(row => {
     const record = JSON.parse(String(row.record));
     const proof = buyerEvidence.qualifications.find(entry => entry.offer === record.offer && entry.transaction === record.transaction);
     return proof ? {...record, verifiedDelivery: proof} : record;
   });
   return {network:"eip155:8453",asset:"USDC",finality:"finalized",minimumPublishedCohort:10,offers:rows,technicalQualifications:qualifications,historicalEvidence:"https://batteries.kinganlogic.com/evidence/commercial-purchase.json"};
 }
 private watch(id:string){return this.db.sql.exec("SELECT * FROM payment_watch WHERE job=?",id).toArray()[0] as unknown as Watch|undefined;}
 nextWatch(){return this.db.sql.exec("SELECT min(due) AS due FROM payment_watch WHERE due IS NOT NULL").one().due;}
 private get automated(){return this.env.SETTLEMENT_MODE==="finalized-base-v1";}
 private transitions(w:Watch){
  const issue=this.db.sql.exec("SELECT reason FROM delivery_exceptions WHERE job=?",w.job).toArray()[0];
  return {authorization:w.origin?"AUTHORIZED":null,execution:w.origin?"ORIGIN_EXECUTED":null,
   financial:w.proof?"SETTLEMENT_VERIFIED":"SETTLEMENT_PENDING",baseFinality:w.proof?"finalized":"pending",
   gatewaySettlement:"not_observed_at_origin",gatewaySettlementEvidence:"ORIGIN_HAS_NO_SETTLEMENT_RECEIPT",
   delivery:issue?.reason==="verified_payment_fulfillment_unavailable"?"DELIVERY_EXCEPTION":w.observation,settlementReceipt:w.proof?JSON.parse(w.proof):null,
   requiresReview:!!issue,exceptionReason:issue?.reason??null};
 }
 private revision(){
   const id=(this.env as unknown as {RELEASE?:{id:string}}).RELEASE?.id;
   return id && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)?id:null;
 }
 private async validFrozen(id:string,data:string,raw:string,expires:number){
   const f=JSON.parse(raw);
   if(!isOffer(f.offer) || !f.result || typeof f.payer!=="string" ||
      f.scopeSha256!==await sha(data) || f.resultSha256!==await sha(JSON.stringify(f.result)) ||
      f.nonce!==await quoteNonce(id,f.scopeSha256,f.resultSha256,f.payer,f.offer,expires))throw Error("frozen_commitment_mismatch");
   return f;
 }
 private anchorRead?:Promise<number>;
 private async quoteStart(){
  const last=this.db.sql.exec("SELECT height,observed FROM quote_anchor WHERE slot=1").toArray()[0];
  const age=last?Date.now()-Number(last.observed):Infinity;
  // An older finalized block is a conservative lower scan bound for a quote
  // which has never been offered for payment. It cannot certify a settlement.
  if(last && age>=0 && age<60000)return Number(last.height);
  if(!this.anchorRead)this.anchorRead=finalizedHead().then(head=>{
   this.db.sql.exec("INSERT OR REPLACE INTO quote_anchor VALUES(1,?,?)",head.height,Date.now());
   return head.height;
  }).finally(()=>{this.anchorRead=undefined;});
  try{return await this.anchorRead;}catch(e){
   if(last && age>=0 && age<3600000 && transientRpcError(e))return Number(last.height);
   throw e;
  }
 }
 async arm(id:string){
   const row=this.one("id",id);
   if(!row || !row.receipt || row.state!=="offer_quote" || row.expires<=Date.now())throw Error("quote_unavailable");
   const revision=this.revision();if(!revision)throw Error("release_identity_unavailable");
   const f=await this.validFrozen(id,row.data,row.receipt,row.expires);
   const commitment=await sha(JSON.stringify([f.payer,f.nonce]));
   const watch=this.watch(id);
   const start=watch?null:await this.quoteStart();
   this.db.transactionSync(()=>{
    const current=this.one("id",id);
    if(!current || current.expires<=Date.now() || current.receipt!==row.receipt || current.state!=="offer_quote")throw Error("quote_changed");
    if(start!==null)this.db.sql.exec("INSERT INTO payment_watch(job,payer,nonce,amount,cursor,quote_until,due) VALUES(?,?,?,?,?,?,?) ON CONFLICT(job) DO NOTHING",id,f.payer,f.nonce,f.purchaseTerms.price.amount,start,row.expires,Date.now()+30000);
    this.db.sql.exec("INSERT OR IGNORE INTO frozen_purchases VALUES(?,?,?,?,?,?)",id,row.receipt!,revision,commitment,row.owner,row.data);
   });
 }
 private frozen(w:Watch){
  return this.db.sql.exec("SELECT quote,revision,commitment,owner,scope FROM frozen_purchases WHERE job=?",w.job).toArray()[0] as
    {quote:string;revision:string;commitment:string;owner:string;scope:string}|undefined;
 }
 private fulfill(row:RecordRow,raw:string,revision:string,commitment:string,origin:{at:string;release:string;source:string}|null,settled:boolean,recoveryOnly=false){
   const f=JSON.parse(raw);
   const receipt={...this.deliveryInfo(f.offer,row.id,f.result),...(f.deliveryMode?{deliveryMode:f.deliveryMode}:{}),id:row.id,offer:f.offer,releaseRevision:revision,policy:f.policy??servicePolicy(f.offer),
    purchaseTerms:f.purchaseTerms,scopeSha256:f.scopeSha256,executedAt:origin?.at??new Date().toISOString(),release:origin?.release??f.quotedRelease??release.version,
    sourceSha256:origin?.source??f.quotedSourceSha256,quotedSourceSha256:f.quotedSourceSha256,resultSha256:f.resultSha256,
    originAuthorization:origin?"verified":"not_observed",buyerAuthorizationCommitment:commitment,
    fulfillmentSource:recoveryOnly?"finalized_nonce_recovery":"authorized_checkout",deliveryAttempt:recoveryOnly?"AVAILABLE_FOR_RECOVERY":"DELIVERY_ATTEMPTED",
    settlement:settled?"seller_verified":"unverified",result:f.result};
   this.db.sql.exec("UPDATE orders SET state='delivered_at_origin',receipt=?,expires=? WHERE id=?",JSON.stringify(receipt),Date.now()+ttl,row.id);
   return receipt;
 }
 private async recoverSettled(w:Watch){
   let row=this.one("id",w.job);
   if(row?.state==="delivered_at_origin"){
    try{
     const receipt=JSON.parse(row.receipt!);
     if(receipt.resultSha256===await sha(JSON.stringify(receipt.result)) && receipt.buyerAuthorizationCommitment===await sha(JSON.stringify([w.payer,w.nonce])))return;
    }catch{/* Preserve the original bytes for review. */}
    this.db.sql.exec("INSERT OR IGNORE INTO delivery_exceptions VALUES(?,'verified_payment_fulfillment_unavailable',?)",w.job,Date.now());
    return;
   }
   const prepared=this.frozen(w);
   // Older armed quotes predate frozen_purchases. Their original quote remains in orders.
   const raw=prepared?.quote??row?.receipt;
   try{
    const data=row?.data??prepared?.scope;
    if(!raw || !data || (row && prepared && (row.owner!==prepared.owner || data!==prepared.scope)))throw Error("frozen_result_unavailable");
    const f=await this.validFrozen(w.job,data,raw,w.quote_until);
    const commitment=await sha(JSON.stringify([w.payer,w.nonce]));
    if(f.nonce!==w.nonce || f.payer!==w.payer || f.purchaseTerms?.price?.amount!==w.amount ||
     prepared && prepared.commitment!==commitment)throw Error("frozen_commitment_mismatch");
    const origin=w.origin?JSON.parse(w.origin):null;
    const revision=origin?.revision??prepared?.revision??this.revision();if(!revision)throw Error("release_identity_unavailable");
    this.db.transactionSync(()=>{
     if(!row && prepared && !this.one("owner",prepared.owner)){
      this.db.sql.exec("INSERT OR IGNORE INTO orders(id,owner,data,state,expires,receipt,settled) VALUES(?,?,?,'offer_quote',?,?,?)",w.job,prepared.owner,prepared.scope,Date.now()+ttl,raw,JSON.parse(w.proof!).transaction);
      row=this.one("id",w.job);
     }
     const current=this.one("id",w.job);
     if(current?.state==="delivered_at_origin")return;
     if(!current || !row || current.receipt!==row.receipt || !this.watch(w.job)?.proof)throw Error("frozen_commitment_mismatch");
     this.fulfill(row,raw,revision,commitment,origin,true,true);
     this.db.sql.exec("DELETE FROM delivery_exceptions WHERE job=?",w.job);
    });
   }catch{
    this.db.sql.exec("INSERT OR IGNORE INTO delivery_exceptions VALUES(?,'verified_payment_fulfillment_unavailable',?)",w.job,Date.now());
   }
 }
 private deliveryInfo(offer:Offer,id:string,result:Record<string,unknown>){
   return {schemaVersion:"bni-purchased-result-1",operation:offerTerms(offer).operation,limitations:result.limitations,
    provenance:offer==="catalog"?"/result/records":offer==="manual"?"/result/record":offer==="resolve"?"/result/findings":"/result/evidence",
    recovery:{method:"POST",url:"https://batteries.kinganlogic.com/readiness/api/v1/result",body:{id},authorization:"same purchase-scoped bearer",retentionSeconds:86400}};
 }
 private closeUnusedHold(job:string,proof:{height:number;hash:string;time:number}){
  return this.db.transactionSync(()=>{
   const live=this.watch(job);
   if(!live || live.proof || live.origin)return false;
   const update=this.db.sql.exec("UPDATE submission_holds SET unused=? WHERE job=? AND unused IS NULL",JSON.stringify({state:"unused_after_quote_expiry",...proof}),job);
   if(!update.rowsWritten)return false;
   this.db.sql.exec("UPDATE payment_watch SET due=NULL,last_error='finalized_unused_after_quote_expiry' WHERE job=?",job);
   return true;
  });
 }
 async advanceSettlement(){
  const due=this.db.sql.exec("SELECT * FROM payment_watch WHERE due<=? ORDER BY due LIMIT 3",Date.now()).toArray() as unknown as Watch[];
  const heads=new Map<string,ReturnType<typeof finalizedHead>>();
  for(const w of due){
   try{
    if(w.proof){await this.finishRecovery(w);continue;}
    if(!w.origin && Date.now()>=w.quote_until && this.db.sql.exec("SELECT 1 FROM submission_holds WHERE job=? AND unused IS NULL",w.job).toArray().length){
     // A finalized unused nonce after the frozen quote deadline conclusively closes
     // this single submission. A used or indeterminate nonce stays on log reconciliation.
     let unused;
     try{unused=await unusedAfterExpiry(w.payer,w.nonce,w.quote_until);}catch{/* Continue the matching-event scan. */}
     if(unused && this.closeUnusedHold(w.job,unused))continue;
    }
    const outcome=await scan(w,heads);
    if(outcome.expired && !w.origin && JSON.parse(this.frozen(w)?.quote??"{}").offer!=="plan"){
     const proof=await unusedAfterExpiry(w.payer,w.nonce,w.quote_until);
     if(!proof)throw Error("nonce_finality_pending");
     // A hold may have arrived during the scan, or its initial quorum read may have failed.
     if(this.closeUnusedHold(w.job,proof))continue;
    }
    this.db.transactionSync(()=>{
     const live=this.watch(w.job);if(!live || live.proof || live.cursor!==w.cursor)return;
     if(outcome.proof){
      const tx=outcome.proof.transaction;
      this.db.sql.exec("UPDATE payment_watch SET proof=?,tx=?,due=?,last_error=NULL WHERE job=?",JSON.stringify(outcome.proof),tx,Date.now(),w.job);
      this.db.sql.exec("UPDATE orders SET settled=? WHERE id=?",tx,w.job);

     }else if(outcome.expired){
      this.db.sql.exec("UPDATE payment_watch SET cursor=?,due=NULL,last_error='no_finalized_authorization_before_expiry' WHERE job=?",outcome.next,w.job);
      if(live.origin)this.db.sql.exec("INSERT OR IGNORE INTO delivery_exceptions VALUES(?,'origin_authorized_settlement_unresolved',?)",w.job,Date.now());
     }else this.db.sql.exec("UPDATE payment_watch SET cursor=?,due=?,attempts=0,last_error=NULL WHERE job=?",outcome.next,Date.now()+30000,w.job);
    });
    const saved=this.watch(w.job);
    if(saved?.proof)await this.finishRecovery(saved);
   }catch(e){
    const reason=e instanceof Error && /^[a-z_]+$/.test(e.message)?e.message:"base_read_incomplete";
    if(["ambiguous_authorization","unexpected_log","unconfirmed_receipt","ambiguous_receipt","log_inclusion","transfer_mismatch","independent_finality_pending"].includes(reason))
     this.db.sql.exec("INSERT OR IGNORE INTO payment_intents SELECT owner,id FROM orders WHERE id=?",w.job);
    this.db.sql.exec("UPDATE payment_watch SET last_error=?,attempts=attempts+1,due=? WHERE job=? AND due IS NOT NULL",reason,Date.now()+Math.min(600000,10000*2**Math.min(w.attempts,6)),w.job);
   }
  }
 }
 private publishQualification(w:Watch,r:RecordRow,observations:Record<string,SqlStorageValue>|undefined){
    if(w.proof && w.origin && JSON.parse(w.origin).qualification && observations?.original && observations.recovered && observations.publish){
      const proof=JSON.parse(w.proof),receipt=JSON.parse(r.receipt!);
      const deferred=JSON.parse(w.origin).deliveryMode===finalizedDelivery;
      const evidence={...(deferred?{deliveryMode:finalizedDelivery,policy:servicePolicy(receipt.offer)}:{}),offer:receipt.offer,operation:receipt.operation,releaseRevision:receipt.releaseRevision,network:proof.network,asset:proof.asset,
       amount:proof.amount,transaction:proof.transaction,blockHash:proof.blockHash,blockNumber:proof.blockNumber,transferLogIndex:proof.transferLogIndex,
       authorizationLogIndex:proof.authorizationLogIndex,finality:"finalized",deliveryEvidence:deferred?"buyer verified the finalized product, a second free retrieval and the gateway receipt":"buyer attested original and recovered product",explorer:"https://basescan.org/tx/"+proof.transaction};
      this.db.sql.exec("INSERT OR IGNORE INTO public_settlements(tx,record) VALUES(?,?)",proof.transaction,JSON.stringify(evidence));
     }
 }
 private async finishRecovery(w:Watch){
   await this.recoverSettled(w);
   this.db.transactionSync(()=>{
    const r=this.one("id",w.job);
    if(r?.state==="delivered_at_origin" && r.receipt && w.proof && !this.db.sql.exec("SELECT 1 FROM delivery_exceptions WHERE job=?",w.job).toArray().length){
     const receipt=JSON.parse(r.receipt),proof=JSON.parse(w.proof);
     if(this.db.sql.exec("INSERT OR IGNORE INTO recognized_sales VALUES(?,?)",w.job,proof.transaction).rowsWritten){
      this.db.sql.exec("UPDATE orders SET expires=max(expires,?) WHERE id=?",Date.now()+ttl,w.job);
      this.db.sql.exec("INSERT INTO settlement_counts VALUES(?,1) ON CONFLICT(offer) DO UPDATE SET fulfilled=fulfilled+1",receipt.offer);
     }
     this.publishQualification(w,r,this.db.sql.exec("SELECT original,recovered,publish FROM qualification_observations WHERE job=?",w.job).toArray()[0]);
    }
    this.db.sql.exec("UPDATE payment_watch SET due=NULL WHERE job=? AND proof IS NOT NULL",w.job);
   });
 }
 private async recordOrigin(action:Offer,r:RecordRow,auth:GatewayAuthorization,input:Record<string,unknown>,w:Watch){
  const snapshot=this.frozen(w),buyer=auth.buyer,revision=this.revision(),now=Date.now();
  if(!revision)return json({error:"release_identity_unavailable"},503);
  if(!buyer || input.id!==r.id || Object.keys(input).length!==1 ||
   now>=Math.min(auth.expires,w.quote_until,buyer.validUntil) || buyer.validUntil>w.quote_until ||
   buyer.nonce!==w.nonce || buyer.payer!==w.payer || w.origin || !this.extraOpen(action,r.id,r.owner,w.payer))
   return json({error:"purchase_or_authorization_mismatch"},403);
  // Recovery can already have completed before the first authorized POST reaches the origin.
  // Only the original quote, kept independently of delivery, can authorize this request.
  const raw=snapshot?.quote??(r.state==="offer_quote"?r.receipt:null);
  if(!raw || (snapshot && (snapshot.owner!==r.owner || snapshot.scope!==r.data ||
     snapshot.commitment!==buyer.commitment || (r.state==="offer_quote" && raw!==r.receipt))))
   return json({error:"frozen_commitment_mismatch"},409);
  try{
   const f=await this.validFrozen(r.id,r.data,raw,w.quote_until);
   if(action!==f.offer || f.nonce!==buyer.nonce || f.payer!==buyer.payer ||
      canonicalScope(f.purchaseTerms)!==canonicalScope(offerTerms(action)))return json({error:"purchase_or_authorization_mismatch"},403);
  }catch{return json({error:"frozen_commitment_mismatch"},409);}
  const deferred=JSON.parse(raw).deliveryMode===finalizedDelivery;
  if(deferred!==finalizedOffer(this.env,action))return json({error:"checkout_mode_changed"},409);
  const deliveryToken=deferred?null:crypto.randomUUID()+crypto.randomUUID(),token=deliveryToken?await sha(deliveryToken):null;
  return this.db.transactionSync(()=>{
   const latest=this.watch(r.id),ts=Date.now();
   const current=this.one("id",r.id);
   const held=this.db.sql.exec("SELECT kind,reference FROM submission_holds WHERE job=?",r.id).toArray()[0];
   if(held && (held.kind!=="buyer_dispatch_committed" || held.reference!==auth.applicationPayloadSha256))return json({error:"previous_submission_use_free_recovery"},409);
   if(!current || current.owner!==r.owner || !(current.state==="offer_quote" && current.receipt===raw || current.state==="delivered_at_origin" && latest?.proof) || !latest || latest.origin || ts>=Math.min(auth.expires,buyer.validUntil,w.quote_until) || this.db.sql.exec("SELECT 1 FROM used WHERE digest IN (?,?)",auth.authorization,buyer.commitment).toArray().length)return json({error:"consumed_or_expired"},409);
   this.db.sql.exec("INSERT INTO used VALUES(?,?),(?,?)",auth.authorization,auth.expires,buyer.commitment,buyer.validUntil);
   const execution={qualification:this.reviewing(action,r.owner) || admitted(this.env,action,this.principal(r.owner),w.payer),deliveryMode:deferred?finalizedDelivery:null,at:new Date(ts).toISOString(),revision,release:release.version,source:sourceLock.sha256,commitment:buyer.commitment,contextDigest:auth.authorization,authorizationValidBefore:buyer.validUntil};
   this.db.sql.exec("UPDATE payment_watch SET origin=?,due=? WHERE job=?",JSON.stringify(execution),ts,r.id);
   if(deferred){
    // A gateway context and an application signature are independent observations.
    // The full product is accessible only after an exact, finalized event for this nonce.
    if(current.state==="offer_quote")this.db.sql.exec("UPDATE orders SET state='accepted_for_settlement' WHERE id=?",r.id);
    return json({id:r.id,offer:action,deliveryMode:finalizedDelivery,status:"accepted_for_settlement",
     resultSha256:JSON.parse(raw).resultSha256,...this.transitions(this.watch(r.id)!),
     recovery:{method:"POST",path:"/readiness/api/v1/result",body:{id:r.id}}},202);
   }
   this.db.sql.exec("UPDATE orders SET delivery=? WHERE id=?",token,r.id);
   const receipt=current.state==="delivered_at_origin"?JSON.parse(current.receipt!):this.fulfill(current,raw,revision,buyer.commitment,execution,!!latest.proof);
   const response=json({...receipt,deliveryToken,...this.transitions(this.watch(r.id)!)});
   response.headers.set("BNI-Delivery-Token",deliveryToken!);return response;
  });
 }
 private async recoverManual(owner:string,value:Record<string,unknown>){
   const x=manualRequest(value);if(!x)return json({error:"invalid_public_manual_scope"},422);
   const row=this.one("owner",owner);
   if(!row || row.state!=="delegate" || row.id!==x.id)return json({error:"unknown_job"},404);
   const progress=JSON.parse(row.receipt!);
   if(progress.target!==x.publisher || !JSON.parse(row.data).products.includes(x.publisher))return json({error:"wrong_job_scope"},409);
   const utcDay=Math.floor(Date.now()/86400000);
   if(progress.manualRequest){
     if(progress.manualRequest!==JSON.stringify(x))return json({error:"intent_already_bound"},409);
     const mayResume=progress.manualBeforeSession === true && progress.manualDay < utcDay && progress.manualAttempts === 1;
     if(!mayResume)return this.projection(row);
   }
   if(progress.stage!=="done")return json({error:"ordinary_research_required"},409);
   if(progress.sources?.[x.publisher]?.some((f:LookupFinding)=>f.url===x.document && f.document))return this.projection(row);
   const {MANUAL_READER:relay}=this.env as unknown as {MANUAL_READER?:ManualRelay};
   const until=Date.parse(this.env.PUBLIC_MANUAL_UNTIL??"");
   const allowed=this.env.PUBLIC_MANUAL_MODE==="enabled" ||
     (this.env.PUBLIC_MANUAL_MODE==="qualification" && owner===this.env.PUBLIC_MANUAL_OWNER_SHA256);
   if(!allowed || !relay || !(Date.now()<until))return json({error:"isolated_recovery_disabled"},503);
   if(!await publisherLinksDocument(x))return json({error:"publisher_link_unverified"},422);
   const reserved=this.db.transactionSync(()=>{
     const latest=this.one("owner",owner);
     if(latest?.id!==row.id || latest.receipt!==row.receipt)return false;
     // One new public investigation per UTC day within this bounded qualification window.
     if(!this.db.sql.exec("INSERT OR IGNORE INTO native_budget VALUES(?)",utcDay).rowsWritten)return false;
     progress.manualBeforeSession=false;progress.manualDay=utcDay;progress.manualAttempts=(progress.manualAttempts??0)+1;
     progress.manualRequest=JSON.stringify(x);progress.stage="reading";progress.claimed=Date.now();
     this.db.sql.exec("UPDATE orders SET receipt=? WHERE id=?",JSON.stringify(progress),row.id);return true;
   });
   if(!reserved){
     const live=this.one("owner",owner);
     if(live?.id===row.id && JSON.parse(live.receipt!).manualRequest===JSON.stringify(x))return this.projection(live);
     return json({error:"research_capacity"},429);
   }
   try{
     const verified=await verifiedManual(x,relay);
     if(verified && "acquisitionError" in verified) {
       progress.manualBeforeSession = verified.retryable === true;
       progress.issues.push(verified.acquisitionError === "publisher_rate_limited"
         ? "The publisher rate-limited its manual. No sandbox was started and the requirements remain unresolved."
         : verified.acquisitionError === "publisher_declined"
           ? "The publisher declined access to its manual. No sandbox was started and the requirements remain unresolved."
           : "The publisher manual could not be acquired. No sandbox was started and the requirements remain unresolved.");
     }else if(verified){
       progress.sources[x.publisher]=[...(progress.sources[x.publisher]??[]),...verified.items];
       progress.native=verified.evidence;
     }else progress.issues.push("The linked manual did not yield an independently verified edition-specific passage.");
   }catch{progress.issues.push("The public manual reader could not finish this investigation.");}
   progress.stage="done";
   this.db.sql.exec("UPDATE orders SET receipt=? WHERE id=? AND owner=? AND state='delegate'",JSON.stringify(progress),row.id,owner);
   const updated=this.one("owner",owner);return updated?this.projection(updated):json({error:"unknown_job"},404);
 }
 private one(where:string,key:string){return this.db.sql.exec("SELECT * FROM orders WHERE "+where+"=? AND (expires>? OR id IN (SELECT job FROM payment_watch WHERE due IS NOT NULL OR job IN (SELECT job FROM delivery_exceptions) OR job IN (SELECT job FROM payment_intents) AND job IN (SELECT id FROM orders WHERE state<>'delivered_at_origin') OR (origin IS NOT NULL OR proof IS NOT NULL) AND job IN (SELECT id FROM orders WHERE state<>'delivered_at_origin')))",key,Date.now()).toArray()[0] as unknown as RecordRow|undefined;}
 // Retain a small replay marker across ordinary result retention. Recovery keeps using the original id.
 private rememberAttempts(){
  this.db.sql.exec(`INSERT OR IGNORE INTO payment_intents(owner,job)
   SELECT o.owner,o.id FROM orders o JOIN payment_watch w ON w.job=o.id
   WHERE w.origin IS NOT NULL OR w.proof IS NOT NULL OR w.tx IS NOT NULL OR w.observation IS NOT NULL
   OR w.last_error IN ('ambiguous_authorization','unexpected_log','unconfirmed_receipt','ambiguous_receipt','log_inclusion','transfer_mismatch','independent_finality_pending')
   OR o.settled IS NOT NULL OR o.state IN ('accepted_for_settlement','delivered_at_origin')
   OR EXISTS(SELECT 1 FROM delivery_exceptions WHERE job=o.id)`);
 }
 // The same bearer can authorize a voluntary distinct purchase after conclusive
 // nonpayment. The original job, nonce, attempt lock and frozen bytes remain in place.
 private principal(storageOwner:string){
  const link=this.db.sql.exec("SELECT principal FROM separate_orders WHERE storage_owner=?",storageOwner).toArray()[0];
  return link?String(link.principal):storageOwner;
 }
 private ownerForJob(principal:string,id:string){
  const link=this.db.sql.exec("SELECT s.storage_owner FROM separate_orders s JOIN orders o ON o.owner=s.storage_owner WHERE s.principal=? AND o.id=?",principal,id).toArray()[0];
  return link?String(link.storage_owner):principal;
 }
 private activeOwner(principal:string){
  const link=this.db.sql.exec("SELECT storage_owner FROM separate_orders WHERE principal=? ORDER BY rowid DESC LIMIT 1",principal).toArray()[0];
  return link?String(link.storage_owner):principal;
 }
 private async separateOrder(principal:string,input:unknown){
  const x=input as {id?:string;requestId?:string;decision?:string}|null;
  if(!x || typeof x.id!=="string" || typeof x.requestId!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x.requestId) ||
     x.decision!=="request_distinct_order_after_verified_nonpayment" || Object.keys(x).length!==3)return json({error:"explicit_distinct_order_intent_required"},400);
  const row=this.one("id",x.id);
  if(!row || row.owner!==this.ownerForJob(principal,x.id))return json({error:"unknown_job"},404);
  const w=this.watch(row.id),held=this.db.sql.exec("SELECT unused FROM submission_holds WHERE job=?",row.id).toArray()[0];
  if(!w || row.state!=="offer_quote" || w.origin || w.proof || row.settled || !held?.unused || Date.now()<w.quote_until)return json({error:"original_payment_unresolved",action:"use_original_status_and_result"},409);
  const resolution=JSON.parse(String(held.unused));
  if(resolution.state!=="unused_after_quote_expiry" || resolution.time<w.quote_until)return json({error:"original_payment_unresolved"},409);
  const scope=JSON.parse(row.data),f=await this.validFrozen(row.id,row.data,row.receipt!,row.expires);
  if(!finalizedOffer(this.env,scope.offer) || f.payer!==w.payer || f.nonce!==w.nonce || !this.extraOpen(scope.offer,row.id,row.owner,w.payer))return json({error:"checkout_closed"},403);
  const storageOwner="separate-"+crypto.randomUUID();
  const branch=this.db.transactionSync(()=>{
   const existing=this.db.sql.exec("SELECT storage_owner,request_id FROM separate_orders WHERE previous_job=? AND principal=?",row.id,principal).toArray()[0];
   if(existing)return existing.request_id===x.requestId?String(existing.storage_owner):null;
   if(this.activeOwner(principal)!==row.owner || this.watch(row.id)?.proof || this.watch(row.id)?.origin)return null;
   this.db.sql.exec("INSERT INTO separate_orders VALUES(?,?,?,?,?)",row.id,principal,storageOwner,x.requestId!,Date.now());
   return storageOwner;
  });
  if(!branch)return json({error:"distinct_order_intent_already_bound"},409);
  return this.stageAdditional(branch,scope);
 }
 private commitDispatch(owner:string,x:Record<string,unknown>){
  if(typeof x.id!=="string" || typeof x.nonce!=="string" || typeof x.payloadSha256!=="string" || !/^[a-f0-9]{64}$/.test(x.payloadSha256) ||
     typeof x.validBefore!=="number" || !Number.isSafeInteger(x.validBefore) || Object.keys(x).length!==4)return json({error:"invalid_dispatch_commitment"},400);
  const {id,nonce,payloadSha256,validBefore}=x;
  return this.db.transactionSync(()=>{
   const row=this.one("id",id),w=this.watch(id);
   if(!row || row.owner!==owner || !w)return json({error:"unknown_job"},404);
   const existing=this.db.sql.exec("SELECT payload_sha256,valid_before FROM dispatch_intents WHERE job=?",id).toArray()[0];
   const hold=this.db.sql.exec("SELECT kind FROM submission_holds WHERE job=?",id).toArray()[0];
   if(row.state!=="offer_quote" || w.origin || w.proof || w.nonce!==nonce || validBefore*1000<=Date.now() || validBefore*1000>w.quote_until ||
      validBefore*1000>Date.now()+3600000 || hold && hold.kind!=="buyer_dispatch_committed")return json({error:"use_original_recovery"},409);
   const f=JSON.parse(row.receipt!);
   if(!finalizedOffer(this.env,f.offer) || !this.extraOpen(f.offer,id,row.owner,w.payer))return json({error:"checkout_closed"},403);
   if(existing && (existing.payload_sha256!==payloadSha256 || existing.valid_before!==validBefore))return json({error:"different_dispatch_already_committed"},409);
   this.db.sql.exec("INSERT OR IGNORE INTO dispatch_intents VALUES(?,?,?,?)",id,payloadSha256,validBefore,Date.now());
   this.db.sql.exec("INSERT OR IGNORE INTO submission_holds(job,kind,observed,reference) VALUES(?,'buyer_dispatch_committed',?,?)",id,Date.now(),payloadSha256);
   this.db.sql.exec("INSERT OR IGNORE INTO payment_intents VALUES(?,?)",owner,id);
   return json({id,dispatch:"committed",payloadSha256,validBefore,paymentSubmittedByThisOperation:false});
  });
 }
 holdSubmission(owner:string,id:string,offer:string,kind:string,reference:string,expectedExpiry?:number){
  owner=this.ownerForJob(owner,id);
  return this.db.transactionSync(()=>{
   const row=this.one("id",id);
   if(!row || row.owner!==owner || row.state!=="offer_quote" || !row.receipt || JSON.parse(row.receipt).offer!==offer ||
     (expectedExpiry!==undefined && row.expires!==expectedExpiry) || !this.watch(id))return false;
   this.db.sql.exec("INSERT OR IGNORE INTO submission_holds(job,kind,observed,reference) VALUES(?,?,?,?)",id,kind,Date.now(),reference);
   this.db.sql.exec("UPDATE submission_holds SET kind=?,reference=? WHERE job=? AND kind='buyer_dispatch_committed'",kind,reference,id);
   this.db.sql.exec("INSERT OR IGNORE INTO payment_intents VALUES(?,?)",owner,id);
   this.db.sql.exec("UPDATE payment_watch SET due=coalesce(min(due,?),?) WHERE job=? AND proof IS NULL",Date.now()+100,Date.now()+100,id);
   return true;
  });
 }
 reservation(owner:string){
  const row=this.db.sql.exec("SELECT id,state,expires FROM orders WHERE owner=?",owner).toArray()[0];
  if(!row)return {state:this.db.sql.exec("SELECT 1 FROM payment_intents WHERE owner=?",owner).toArray().length?"recovery_only":"no_retained_reservation",expires:null};
  const watch=this.watch(String(row.id));
  const monitor=this.db.sql.exec(`SELECT w.last_error AS watcherError,w.attempts AS readRetries,(SELECT kind FROM submission_holds WHERE job=o.id) AS submissionHold,(SELECT unused FROM submission_holds WHERE job=o.id) AS finalizedUnused,w.cursor AS scanFrom,w.due AS nextRead,
   (f.job IS NOT NULL) AS hasSnapshot,(f.quote=o.receipt AND f.scope=o.data AND f.owner=o.owner) AS snapshotMatches,
   EXISTS(SELECT 1 FROM payment_intents WHERE owner=o.owner) AS paymentLocked,
   EXISTS(SELECT 1 FROM delivery_exceptions WHERE job=o.id) AS hasException
   FROM orders o LEFT JOIN payment_watch w ON w.job=o.id LEFT JOIN frozen_purchases f ON f.job=o.id WHERE o.id=?`,row.id).toArray()[0];
  const successor=this.db.sql.exec(`SELECT o.state,o.expires,(w.origin IS NOT NULL) AS originExecuted,(w.proof IS NOT NULL) AS settlementVerified
   FROM separate_orders s JOIN orders o ON o.owner=s.storage_owner LEFT JOIN payment_watch w ON w.job=o.id
   WHERE s.principal=? ORDER BY s.rowid DESC LIMIT 1`,owner).toArray()[0];
  return {monitor,state:watch?.proof?"settlement_verified":monitor?.finalizedUnused?"original_attempt_closed_unpaid":watch?.origin?"origin_executed":String(row.state),expires:Number(row.expires),...(successor?{successor}:{})};
 }
 private unsigned(row:RecordRow){
  return this.db.sql.exec(`SELECT w.payer,w.nonce,w.quote_until FROM orders o
   JOIN payment_watch w ON w.job=o.id JOIN frozen_purchases f ON f.job=o.id AND f.owner=o.owner AND f.quote=o.receipt AND f.scope=o.data
   WHERE o.id=? AND o.owner=? AND o.state='offer_quote' AND o.expires=? AND o.settled IS NULL AND o.delivery IS NULL
   AND w.quote_until=o.expires AND w.origin IS NULL AND w.proof IS NULL AND w.tx IS NULL AND w.observation IS NULL
   AND NOT EXISTS(SELECT 1 FROM used WHERE digest=f.commitment)
   AND NOT EXISTS(SELECT 1 FROM payment_intents WHERE owner=o.owner)
   AND NOT EXISTS(SELECT 1 FROM recognized_sales WHERE job=o.id)
   AND NOT EXISTS(SELECT 1 FROM qualification_observations WHERE job=o.id)
   AND NOT EXISTS(SELECT 1 FROM delivery_exceptions WHERE job=o.id)`,row.id,row.owner,row.expires).toArray()[0];
 }
 private async retireUnsigned(row:RecordRow){
  const candidate=this.unsigned(row);
  if(!candidate)return "original_order_requires_recovery";
  const f=await this.validFrozen(row.id,row.data,row.receipt!,row.expires);
  if(f.payer!==candidate.payer || f.nonce!==candidate.nonce)return "frozen_nonce_mismatch";
  let proof;
  try{proof=await unusedAfterExpiry(f.payer,f.nonce,row.expires);}catch(e){return e instanceof Error?e.message:"nonce_check_unavailable";}
  if(!proof)return "waiting_for_nonce_proof";
  const hash=proof.hash;
  this.db.transactionSync(()=>{
   const current=this.unsigned(row);
   if(current?.nonce!==f.nonce || current?.payer!==f.payer)return;
   this.db.sql.exec("INSERT OR IGNORE INTO quote_renewals VALUES(?,?,?,?,?,?)",row.id,row.owner,row.expires,f.nonce,hash,Date.now());
   this.db.sql.exec("DELETE FROM payment_watch WHERE job=?",row.id);
   this.db.sql.exec("DELETE FROM frozen_purchases WHERE job=?",row.id);
   this.db.sql.exec("DELETE FROM orders WHERE id=? AND owner=?",row.id,row.owner);
  });
 }
 clean(){this.rememberAttempts();this.db.sql.exec("DELETE FROM quote_renewals WHERE recorded<?",Date.now()-ttl);this.db.sql.exec("DELETE FROM connections WHERE job NOT IN (SELECT id FROM orders WHERE expires>?)",Date.now());this.db.sql.exec("DELETE FROM shares WHERE expires<=?",Date.now());this.db.sql.exec("DELETE FROM research WHERE expires<=?",Date.now());this.db.sql.exec("DELETE FROM orders WHERE expires<=? AND id NOT IN (SELECT job FROM payment_watch WHERE due IS NOT NULL OR job IN (SELECT job FROM delivery_exceptions) OR job IN (SELECT job FROM payment_intents) AND job IN (SELECT id FROM orders WHERE state<>'delivered_at_origin') OR (origin IS NOT NULL OR proof IS NOT NULL) AND job IN (SELECT id FROM orders WHERE state<>'delivered_at_origin'))",Date.now());this.db.sql.exec("DELETE FROM payment_watch WHERE job NOT IN (SELECT id FROM orders) AND job NOT IN (SELECT job FROM delivery_exceptions) AND due IS NULL");this.db.sql.exec("DELETE FROM qualification_observations WHERE job NOT IN (SELECT id FROM orders)");this.db.sql.exec("DELETE FROM frozen_purchases WHERE job NOT IN (SELECT id FROM orders) AND job NOT IN (SELECT job FROM payment_watch)");this.db.sql.exec("DELETE FROM delivery_reads WHERE job NOT IN (SELECT id FROM orders)");this.db.sql.exec("DELETE FROM used WHERE expires<=?",Date.now());}
 private nativeReader(){
   return configuredNativeDocuments(this.env,async()=>{
     if(this.env.NATIVE_PILOT_ONCE==="1")return this.db.sql.exec("INSERT OR IGNORE INTO native_budget VALUES(-1)").rowsWritten===1;
     const day=Math.floor(Date.now()/86400000);
     this.db.sql.exec("DELETE FROM native_budget WHERE day>=0 AND day<?",day);
     return this.db.sql.exec("INSERT OR IGNORE INTO native_budget VALUES(?)",day).rowsWritten===1;
   });
 }
 private documentRelay(){
   const bindings=this.env as unknown as {PILOT_READER?:{read(url:string):Promise<NativeReceipt>}};
   if(this.env.NATIVE_PILOT_ONCE!=="1" || this.env.NATIVE_RECOVERY!=="1" || !bindings.PILOT_READER || !this.env.PILOT_PUBLISHER ||
      !this.env.PILOT_DOCUMENT || !this.env.PILOT_TITLE || !/^[a-f0-9]{64}$/.test(this.env.PILOT_DIGEST??""))return;
   return {relay:bindings.PILOT_READER,publisher:this.env.PILOT_PUBLISHER,url:this.env.PILOT_DOCUMENT,title:this.env.PILOT_TITLE,sha:this.env.PILOT_DIGEST};
 }
 private delegate(owner:string,input:unknown){
   const plan=parseInput(input);
   if(!plan)return json({error:"invalid_scope"},400);
   const data=JSON.stringify(plan);
   const previous=this.one("owner",owner);
   if(previous){
     if(previous.state!=="delegate" || previous.data!==data)return json({error:"intent_already_bound"},409);
     const progress=JSON.parse(previous.receipt!);
     if(progress.stage==="waiting_for_provider" && (this.nativeReader() || this.documentRelay())){
       progress.stage="pending";
       this.db.sql.exec("UPDATE orders SET receipt=? WHERE id=?",JSON.stringify(progress),previous.id);
       return this.projection(this.one("owner",owner)!);
     }
     return this.projection(previous);
   }
   if(Number(this.db.sql.exec("SELECT count(*) AS n FROM orders WHERE id NOT IN (SELECT job FROM submission_holds WHERE unused IS NOT NULL)").one().n)>=120)return json({error:"capacity"},429);
   const started=Date.now(),id=crypto.randomUUID();
   const target=plan.products.filter(q=>identify(q).state!=="exact").map(researchTarget).find(t=>t!==undefined);
   const progress={started,target:target?.url,stage:target?"pending":"done",sources:{},issues:[]};
   this.db.sql.exec("INSERT INTO orders(id,owner,data,state,expires,receipt) VALUES(?,?,?,'delegate',?,?)",id,owner,data,started+ttl,JSON.stringify(progress));
   return this.projection(this.one("owner",owner)!);
 }
 pendingResearch(){
   return this.db.sql.exec("SELECT id,receipt FROM orders WHERE state='delegate' AND expires>? AND json_extract(receipt,'$.stage')='pending' ORDER BY rowid LIMIT 1",Date.now()).toArray()[0];
 }
 async advanceResearch(){
   const row=this.pendingResearch();if(!row)return;
   const progress=JSON.parse(String(row.receipt));
   const sources:Record<string,LookupFinding[]>=progress.sources;
   const save=()=>this.db.sql.exec("UPDATE orders SET receipt=? WHERE id=? AND state='delegate'",JSON.stringify(progress),row.id);
   // Reserve before any I/O. A restart with uncertain delivery never repeats a hosted session.
   progress.stage="reading";progress.claimed=Date.now();save();
   const target=researchTarget(progress.target);
   if(target){
     const keep=(result:Awaited<ReturnType<typeof researchPage>>)=>{
       const findings=sources[target.url]??[];
       for(const f of result.facts){
         const {requirements,source,role,documentSha256,...details}=f;
         if(!findings.some(prior=>prior.url===source && JSON.stringify(prior.extraction)===JSON.stringify(requirements))){
           findings.push({...details,extraction:requirements,source:role as LookupFinding["source"],url:source,
             host:new URL(source).hostname,document:!!documentSha256,manualSha256:documentSha256});
         }
       }
       sources[target.url]=findings;save();
     };
     try{
       const pinned=this.documentRelay();
       if(pinned?.publisher===target.url && progress.ordinary && progress.stage==="reading"){
         // Resume at the first unmet requirement. Keep the original 429 and the independently acquired publisher link.
         if(this.db.sql.exec("INSERT OR IGNORE INTO native_budget VALUES(-1)").rowsWritten===1){
           const receipt=await pinned.relay.read(pinned.url);
           const reading=await confirmedNative(receipt,pinned.url);
           const finding=reading?.sha256===pinned.sha && reading?nativeFinding(pinned.title,null,pinned.title,pinned.url,reading):undefined;
           progress.native={source:pinned.url,stage:receipt.stage,sessionId:receipt.sessionId,closed:receipt.closed,ms:receipt.elapsedMs,
             documentSha256:reading?.sha256,bytes:reading?.bytes,verifiedFinding:!!finding};
           if(finding){
             const list=sources[target.url]??=[];
             for(let f:LookupFinding|undefined=finding;f;f=f.supplement??undefined)list.push({...f,canonicalName:pinned.title,supplement:undefined});
           }else progress.issues.push("Isolated research did not verify an edition-specific requirement.");
         }else progress.issues.push("The controlled research session has already been reserved.");
         progress.stage="done";save();return;
       }
       const ordinary=await researchPage(target);keep(ordinary);
       progress.ordinary={state:ordinary.state,source:ordinary.source,stages:ordinary.stages,requests:ordinary.requests,ms:ordinary.ms};
       if(this.env.NATIVE_PILOT_ONCE==="1" && !this.nativeReader()){
         progress.stage="waiting_for_provider";save();return;
       }
       // A publisher-linked document can resolve unmet facets even after a partial page.
       const native=ordinary.stages?.includes("publisher_links")?this.nativeReader():undefined;
       if(native)keep(await researchPage(target,fetch,native));
     }catch{progress.issues.push("Source acquisition interrupted; retained evidence is available.");}
   }
   progress.stage="done";save();
 }
 private projection(row:RecordRow){
   const progress=JSON.parse(row.receipt!);
   const input:PlanInput=JSON.parse(row.data);
   if(row.field && row.answer)this.applyAnswer(input,row.field,row.answer);
   const result=delegationView(input,progress.sources,progress.started);
   const stopped=progress.stage==="reading" && Date.now()-progress.claimed>120000;
   const hasEvidence=result.evidence.some(row=>row.sources.length>0);
   const status=progress.stage==="waiting_for_provider"?"awaiting_external_research":progress.stage==="pending"?"accepted":stopped?"interrupted":progress.stage==="reading"?"researching":row.field && !row.answer?"awaiting_household_input":
     !hasEvidence?(progress.issues.length?"failed":"unresolved"):result.unresolved.length?"partial":"complete_within_scope";
   return json({id:row.id,status,expiresAt:row.expires,result,issues:progress.issues,...(progress.ordinary?{ordinary:progress.ordinary}:{}),...(progress.native?{native:progress.native}:{}),
     openHouseholdField:row.answer?null:row.field,settlement:"none",scope:this.env.NATIVE_PILOT_ONCE==="1"?"controlled research pilot":"delegated product readiness"});
 }
 private invitation(r:RecordRow,field:unknown,view:ReturnType<typeof delegationView>["plan"]){
   const allowed=[...view.shopping.filter(x=>x.toBuy>0).map(x=>x.item),...view.tools.filter(t=>!t.owned).map(t=>t.name)];
   if(typeof field!=="string" || !allowed.includes(field) || r.answer)return json({error:"no_such_open_field"},422);
   if(r.field && r.field!==field)return json({error:"one_question_per_job"},409);
   const now=Date.now();
   const link=this.db.sql.exec("SELECT expires,revoked FROM connections WHERE job=?",r.id).toArray()[0];
   if(link?.revoked)return json({error:"connection_revoked"},410);
   const reuse=r.code && link && Number(link.expires)>now;
   const signature=crypto.randomUUID().replaceAll("-","").slice(0,24);
   const code=reuse?r.code!:(this.env.NATIVE_PILOT_ONCE==="1"?"p-":"")+signature;
   const expires=reuse?Number(link.expires):Math.min(r.expires,now+15*60000);
   this.db.transactionSync(()=>{
     this.db.sql.exec("UPDATE orders SET code=?,field=?,chat=? WHERE id=?",code,field,reuse?r.chat:null,r.id);
     this.db.sql.exec("INSERT OR REPLACE INTO connections VALUES(?,?,0)",r.id,expires);
   });
   const text="SHARE "+code;
   const number=this.env.LINQ_PUBLIC_NUMBER;
   return json({job:r.id,field,expiresAt:expires,reference:code,
     ...(number && /^\+[1-9]\d{7,14}$/.test(number)?{smsUrl:"sms:"+number+"?&body="+encodeURIComponent(text)}:{}),
     instruction:"To review and consent to sharing this single answer, text BNI: "+text,products:JSON.parse(r.data).products.length});
 }
 private reviewing(offer:Offer,owner:string){
   return this.env.EXTRA_CHECKOUT==="qualification" && this.env.QUALIFICATION_OFFER===offer &&
     owner===this.env.QUALIFICATION_OWNER_SHA256;
 }
 private extraOpen(offer:Offer,id:string,owner:string,payer?:string){
   if(finalizedOffer(this.env,offer))return admitted(this.env,offer,this.principal(owner),payer) || this.qualifiedOffers().some(o=>o.id===offer);
   if(offer==="plan")return this.automated && gatewayBound(this.env.GATEWAY_BOUND_OFFERS,offer) && purchaseEnabled(this.env.COMMERCIAL_ENABLED,this.env.QUALIFICATION_JOB_ID,id);
   return acceptingOffers(this.env).some(row=>row.id===offer) || (this.reviewing(offer,owner) && gatewayBound(this.env.GATEWAY_BOUND_OFFERS,offer) && qualificationOpen(this.env.EXTRA_CHECKOUT,this.env.QUALIFICATION_OFFER,this.env.EXTRA_JOB_ID,offer,id));
 }
 private async stageAdditional(owner:string,request:Record<string,unknown>):Promise<Response>{
   const selected=request.offer;
   if(!isOffer(selected) || (selected==="plan" && !this.automated))return json({error:"invalid_scope"},400);
   const {payer,...scope}=request;
   if(payer!==undefined&&(typeof payer!=="string"||!/^0x[a-f0-9]{40}$/i.test(payer)))return json({error:"invalid_payer"},400);
   const payerAddress=typeof payer==="string"?payer.toLowerCase():null;
   const encoded=canonicalScope({...scope,payer:payerAddress});
   if(scope.offer==="cart"){
    const {offer,...legacy}=scope;
    const original=parseInput(legacy);
    if(original && original.products.length<=2 && assess(original,Date.now()))return this.execute("preflight",owner,legacy);
   }
   if(selected!=="plan" && !admitted(this.env,selected,this.principal(owner),payerAddress) && !this.qualifiedOffers().some(o=>o.id===selected) && !this.reviewing(selected,owner) && !acceptingOffers(this.env).some(row=>row.id===selected))
     return json({error:"invalid_scope"},400);
   let renewalReason:string|undefined;
   let earlier=this.one("owner",owner);
   if(earlier?.data===encoded && earlier.state==="offer_quote" && earlier.expires<=Date.now() && selected!=="plan"){
    renewalReason=await this.retireUnsigned(earlier);
    earlier=this.one("owner",owner);
   }
   if(earlier && earlier.data!==encoded)return json({error:"intent_already_bound"},409);
   const describe=(row:RecordRow)=>{
    const f=JSON.parse(row.receipt!);
    return json({...(renewalReason && row.expires<=Date.now()?{reason:renewalReason}:{}),...(f.deliveryMode?{deliveryMode:f.deliveryMode}:{}),id:row.id,eligible:true,purchasable:row.state==="offer_quote" && row.expires>Date.now() && !this.db.sql.exec("SELECT 1 FROM payment_intents WHERE owner=?",row.owner).toArray().length && this.extraOpen(f.offer,row.id,row.owner,f.payer),status:row.state,
     terms:f.purchaseTerms,policy:servicePolicy(f.offer),resultSha256:f.resultSha256,scopeSha256:f.scopeSha256,
     authorizationNonce:f.nonce,expiresAt:row.expires,limitations:f.result.limitations,recovery:"Use the same bearer with the free status and result operations. Never resubmit an uncertain payment."});
   };
   if(earlier)return describe(earlier);
   const {offer,...planScope}=scope;
   const plan=offer==="plan"?parseInput(planScope):null;
   const planResult=plan?assess(plan,Date.now()):null;
   const staged=planResult?{offer:"plan" as const,result:planResult,limitations:planResult.limitations,expires:Math.min(Date.now()+900000,...planResult.evidence.map(r=>Date.parse(r.reviewedAt)+reviewLifetimeMs))}:stageOffer(scope,Date.now());
   if(!staged)return json({eligible:false,purchasable:false,gaps:["The requested edition, document, comparison or quantity is outside verified coverage."]});
   if(staged.offer==="plan" && selected!=="plan"){
    // The legacy plan must keep its exact original request, quote and receipt behavior.
    const {offer,...legacy}=scope;
    return this.execute("preflight",owner,legacy);
   }
   const purchaseTerms=offerTerms(staged.offer);
   if(payerAddress==="0x22cf7241e3e24ed0d22d710c86a497084da625cd" || payerAddress==="0x"+"0".repeat(40))return json({error:"distinct_buyer_required"},400);
   if(!payerAddress)return json({eligible:true,purchasable:false,terms:purchaseTerms,limitations:staged.limitations,
    action:"Repeat free preflight with an intended public payer address to bind a quote. No payment is requested."});
   const id=crypto.randomUUID(),resultSha256=await sha(JSON.stringify(staged.result)),scopeSha256=await sha(encoded);
   const nonce=await quoteNonce(id,scopeSha256,resultSha256,payerAddress,staged.offer,staged.expires);
   const frozen=JSON.stringify({...(finalizedOffer(this.env,staged.offer)?{deliveryMode:finalizedDelivery}:{}),offer:staged.offer,purchaseTerms,policy:servicePolicy(staged.offer),scopeSha256,resultSha256,result:staged.result,nonce,payer:payerAddress,quotedRelease:release.version,quotedSourceSha256:sourceLock.sha256});
   if(new TextEncoder().encode(frozen).byteLength>maxPreparedBytes)return json({eligible:false,purchasable:false,error:"prepared_result_too_large"},422);
   return this.db.transactionSync(()=>{
    const row=this.one("owner",owner);
    if(row)return row.data===encoded?describe(row):json({error:"intent_already_bound"},409);
    if(this.db.sql.exec("SELECT 1 FROM payment_intents WHERE owner=? UNION ALL SELECT 1 FROM frozen_purchases WHERE owner=? LIMIT 1",owner,owner).toArray().length)
     return json({eligible:true,purchasable:false,status:"use_original_recovery"});
    if(staged.expires<=Date.now())return json({error:"quote_expired"},409);
    if(Number(this.db.sql.exec("SELECT count(*) AS n FROM orders WHERE id NOT IN (SELECT job FROM submission_holds WHERE unused IS NOT NULL)").one().n)>=120)return json({error:"capacity"},429);
    this.db.sql.exec("INSERT INTO orders(id,owner,data,state,expires,receipt) VALUES(?,?,?,'offer_quote',?,?)",id,owner,encoded,staged.expires,frozen);
    return describe(this.one("owner",owner)!);
   });
 }
 private async deliverAdditional(action:Offer,r:RecordRow,input:Record<string,unknown>,auth?:GatewayAuthorization){
   if(r.state!=="offer_quote"||!r.receipt)return json({error:"use_free_status_or_recovery"},409);
   if(Object.keys(input).some(k=>k!=="id"))return json({error:"checkout_accepts_only_job_id"},400);
   const f=JSON.parse(r.receipt),buyer=auth?.buyer;
   if(!auth || !buyer || auth.verifiedBuyerCommitment!==buyer.commitment || f.offer!==action || !this.extraOpen(action,r.id,r.owner) ||
     canonicalScope(f.purchaseTerms)!==canonicalScope(offerTerms(action)) || buyer.nonce!==f.nonce || buyer.payer!==f.payer ||
     buyer.validUntil>r.expires || buyer.validUntil<=Date.now())return json({error:"purchase_or_authorization_mismatch"},403);
   const releaseRevision=(this.env as unknown as {RELEASE?:{id:string}}).RELEASE?.id;
   if(!releaseRevision || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(releaseRevision))
     return json({error:"release_identity_unavailable"},503);
   const deliveryToken=crypto.randomUUID()+crypto.randomUUID(),delivery=await sha(deliveryToken);
   const receipt={...this.deliveryInfo(action,r.id,f.result),id:r.id,offer:action,releaseRevision,policy:servicePolicy(action),purchaseTerms:f.purchaseTerms,scopeSha256:f.scopeSha256,
     executedAt:new Date().toISOString(),release:release.version,sourceSha256:sourceLock.sha256,quotedSourceSha256:f.quotedSourceSha256,
     resultSha256:f.resultSha256,originAuthorization:"verified",buyerAuthorizationCommitment:buyer.commitment,settlement:"unverified",result:f.result};
   return this.db.transactionSync(()=>{
    const current=this.one("owner",r.owner),now=Date.now();
    if(current?.id!==r.id || current.state!=="offer_quote" || auth.expires<=now || buyer.validUntil<=now ||
      this.db.sql.exec("SELECT digest FROM used WHERE digest IN (?,?)",auth.authorization,buyer.commitment).toArray().length)
     return json({error:"consumed_or_expired",action:"use_free_result"},409);
    this.db.sql.exec("INSERT INTO used VALUES(?,?),(?,?)",auth.authorization,auth.expires,buyer.commitment,buyer.validUntil);
    this.db.sql.exec("UPDATE orders SET state='delivered_at_origin',receipt=?,delivery=?,expires=? WHERE id=?",JSON.stringify(receipt),delivery,now+ttl,r.id);
    const response=json({...receipt,deliveryToken});response.headers.set("BNI-Delivery-Token",deliveryToken);return response;
   });
 }
 async execute(action:string,owner:string,input:unknown,auth?:GatewayAuthorization):Promise<Response>{
  this.clean();
  if(action==="new-order")return this.separateOrder(owner,input);
  if(action==="preflight" && input && typeof input==="object" && Object.hasOwn(input,"offer"))owner=this.activeOwner(owner);
  else if(input && typeof input==="object" && "id" in input && typeof input.id==="string")owner=this.ownerForJob(owner,input.id);
  if(action==="submission-intent" && input && typeof input==="object")return this.commitDispatch(owner,input as Record<string,unknown>);
  if(action==="delegate")return this.delegate(owner,input);
  if(action==="shared-result"){
    const row=this.db.sql.exec("SELECT receipt FROM orders JOIN shares ON job=id WHERE shares.digest=? AND shares.expires>? AND orders.expires>?",owner,Date.now(),Date.now()).toArray()[0];
    if(typeof row?.receipt!=="string")return json({error:"share_unavailable"},404);
    const r=JSON.parse(row.receipt);
    return json({scope:"original purchased result only",result:r.result,resultSha256:r.resultSha256});
  }
  if(action==="recover-research" && input && typeof input==="object" && Object.keys(input).length)return this.recoverManual(owner,input as Record<string,unknown>);
  if(action==="recover-research"){
    const prev=this.db.sql.exec("SELECT * FROM research WHERE owner=?",owner).toArray()[0];
    if(!prev || !prev.result)return json({error:"ordinary_research_required"},409);
    const original=JSON.parse(String(prev.result));
    if(prev.recovery)return json(original);
    const target=researchTarget(prev.url);if(!target)return json({error:"unsupported_source"},422);
    const native=this.nativeReader();
    if(!native)return json({error:"isolated_recovery_disabled",ordinary:original},503);
    this.db.sql.exec("UPDATE research SET recovery=1 WHERE owner=?",owner);
    let assisted;try{assisted=await researchPage(target,fetch,native);}catch{assisted={state:"unresolved",reason:"isolated_read_unavailable"};}
    const result={ordinary:original,assisted,billable:false};
    this.db.sql.exec("UPDATE research SET result=? WHERE owner=?",JSON.stringify(result),owner);
    return json(result);
  }
  if(action==="research"){
    const target=researchTarget((input as {url?:unknown})?.url);if(!target)return json({error:"supported_public_publisher_link_required"},422);
    const previous=this.db.sql.exec("SELECT * FROM research WHERE owner=?",owner).toArray()[0];
    if(previous)return previous.url!==target.url?json({error:"intent_already_bound"},409):previous.result?json(JSON.parse(String(previous.result))):json({state:"reading"},202);
    if(Number(this.db.sql.exec("SELECT count(*) AS n FROM research").one().n)>=50)return json({error:"research_capacity"},429);
    this.db.sql.exec("INSERT INTO research(owner,url,result,expires) VALUES(?,?,NULL,?)",owner,target.url,Date.now()+900000);
    let result;try{result=await researchPage(target);}catch{result={state:"unresolved",source:target.url,billable:false};}
    this.db.sql.exec("UPDATE research SET result=? WHERE owner=?",JSON.stringify(result),owner);
    return json(result);
  }
  if(action==="preflight" && input && typeof input==="object" && Object.hasOwn(input,"offer"))return this.stageAdditional(owner,input as Record<string,unknown>);
  if(action==="preflight"){
   const plan=parseInput(input);if(!plan)return json({error:"invalid_plan"},400);
   const encoded=JSON.stringify(plan);
   const before=this.one("owner",owner);
   if(before && (before.state==="delegate" || before.data!==encoded))return json({error:"intent_already_bound"},409);
   let snapshot:string|undefined;
   let quoteExpiry=0;
   if(!before?.receipt){
    const reviewed=Date.now();
    const result=assess(plan,reviewed);
    if(!result)return json({eligible:false,purchasable:false,identities:plan.products.map(identify),reason:"Edition or reviewed preparation coverage is incomplete."});
    quoteExpiry=Math.min(reviewed+15*60000,...result.evidence.map(row=>Date.parse(row.reviewedAt)+reviewLifetimeMs));
    snapshot=JSON.stringify({result,resultSha256:await sha(JSON.stringify(result)),quotedSourceSha256:sourceLock.sha256,terms:quotedTerms});
   }
   return this.db.transactionSync(()=>{
    let r=this.one("owner",owner);
    if(r && (r.state==="delegate" || r.data!==encoded))return json({error:"intent_already_bound"},409);
    if(!r?.receipt){
     if(!snapshot || quoteExpiry<=Date.now())return json({error:"refresh_free_preflight"},409);
     if(r){
      // Bind an unexecuted quote from the previous release on its next free preflight.
      this.db.sql.exec("UPDATE orders SET receipt=?,expires=min(expires,?) WHERE id=?",snapshot,quoteExpiry,r.id);
     }else{
      if(Number(this.db.sql.exec("SELECT count(*) AS n FROM orders WHERE id NOT IN (SELECT job FROM submission_holds WHERE unused IS NOT NULL)").one().n)>=120)return json({error:"capacity"},429);
      this.db.sql.exec("INSERT INTO orders(id,owner,data,state,expires,receipt) VALUES(?,?,?,'eligible',?,?)",crypto.randomUUID(),owner,encoded,quoteExpiry,snapshot);
     }
     r=this.one("owner",owner)!;
    }
    const frozen=JSON.parse(r.receipt!);
    if(r.state==="eligible" && frozen.terms!==quotedTerms)return json({error:"quote_terms_changed",action:"start_new_free_preflight"},409);
    return json({eligible:true,purchasable:r.state==="eligible" && purchaseEnabled(this.env.COMMERCIAL_ENABLED,this.env.QUALIFICATION_JOB_ID,r.id),id:r.id,status:r.state,price,scope:frozen.result.scope,limitations:frozen.result.limitations,resultSha256:frozen.resultSha256,policy,operation:PAID,expiresAt:r.expires});
   });
  }
  const r=this.one("owner",owner);
  const body=input as {id?:unknown;deliveryToken?:unknown;field?:unknown};
  if(!r || body?.id!==r.id){
   if(typeof body?.id==="string" && (action==="status" || action==="result")){
    const missing=this.watch(body.id);
    if(missing?.proof && this.frozen(missing)?.owner===owner)return json({id:body.id,status:"DELIVERY_EXCEPTION",...this.transitions(missing),requiresReview:true},409);
   }
   return json({error:"unknown_job"},404);
  }
  const w=this.watch(r.id);
  if(w){
   if(action==="status" && this.db.sql.exec("SELECT 1 FROM delivery_exceptions WHERE job=?",r.id).toArray().length)return json({id:r.id,status:r.state,purchasable:false,...this.transitions(w)});
   const held=this.db.sql.exec("SELECT kind,unused FROM submission_holds WHERE job=?",r.id).toArray()[0],submissionHold=held?.kind;
   if(held?.unused && !w.proof && (action==="status" || action==="result"))
    return json({id:r.id,status:"original_attempt_closed_unpaid",purchasable:false,submissionHold,settlementResolution:JSON.parse(String(held.unused)),resultSha256:JSON.parse(r.receipt!).resultSha256},action==="result"?409:200);
   if(action==="status")return json({id:r.id,status:r.state,submissionHold:submissionHold??null,quoteExpiresAt:w.quote_until,authorizationValidBefore:w.origin?(JSON.parse(w.origin).authorizationValidBefore??null):null,authorizationMaxSeconds:3600,resultSha256:JSON.parse(r.receipt!).resultSha256,purchasable:r.state==="offer_quote" && w.quote_until>Date.now() && !this.db.sql.exec("SELECT 1 FROM payment_intents WHERE owner=?",r.owner).toArray().length && this.extraOpen(JSON.parse(r.receipt!).offer,r.id,r.owner,w.payer),...this.transitions(w),exception:this.db.sql.exec("SELECT last_error FROM payment_watch WHERE job=?",r.id).one().last_error});
   if(action==="delivery-observation"){
    const v=input as {resultSha256?:string;observation?:string;publishQualification?:boolean};
    if(!["BUYER_DELIVERY_CONFIRMED","DELIVERY_RECOVERED","DELIVERY_EXCEPTION"].includes(v.observation??"") || v.resultSha256!==JSON.parse(r.receipt!).resultSha256 || (!w.origin && !w.proof) || (v.observation!=="DELIVERY_EXCEPTION" && r.state!=="delivered_at_origin"))return json({error:"invalid_observation"},409);
    if(w.origin && JSON.parse(w.origin).deliveryMode===finalizedDelivery && v.observation!=="DELIVERY_EXCEPTION"){
     const tokens=this.db.sql.exec("SELECT first,second FROM delivery_reads WHERE job=?",r.id).toArray()[0];
     if(!tokens || (input as {readToken?:unknown}).readToken!==tokens[v.observation==="BUYER_DELIVERY_CONFIRMED"?"first":"second"])return json({error:"authenticated_product_read_required"},409);
    }
    if(v.publishQualification && w.origin && JSON.parse(w.origin).deliveryMode===finalizedDelivery){
     const claim=input as {gatewayTransaction?:string};
     if(!w.proof || claim.gatewayTransaction!==JSON.parse(w.proof).transaction || v.observation!=="DELIVERY_RECOVERED")return json({error:"verified_payment_receipt_required"},409);
    }
    this.db.transactionSync(()=>{
    this.db.sql.exec("UPDATE payment_watch SET observation=? WHERE job=? AND (observation IS NULL OR observation='DELIVERY_EXCEPTION' OR ?='DELIVERY_RECOVERED')",v.observation!,r.id,v.observation!);
     this.db.sql.exec("INSERT INTO qualification_observations(job,original,recovered,publish) VALUES(?,?,?,?) ON CONFLICT(job) DO UPDATE SET original=max(original,excluded.original),recovered=max(recovered,excluded.recovered),publish=max(publish,excluded.publish)",r.id,Number(v.observation==="BUYER_DELIVERY_CONFIRMED"),Number(v.observation==="DELIVERY_RECOVERED"),Number(v.publishQualification===true));
     const observations=this.db.sql.exec("SELECT original,recovered,publish FROM qualification_observations WHERE job=?",r.id).one();
     this.publishQualification(w,r,observations);
    });
    return json({id:r.id,...this.transitions(this.watch(r.id)!)});
   }
   const sameDispatch=submissionHold==="buyer_dispatch_committed" && !!auth?.applicationPayloadSha256 &&
    this.db.sql.exec("SELECT 1 FROM dispatch_intents WHERE job=? AND payload_sha256=? AND valid_before=?",r.id,auth.applicationPayloadSha256,(auth.buyer?.validUntil??0)/1000).toArray().length===1;
   if(isOffer(action) && submissionHold && !sameDispatch)return json({error:"previous_submission_use_free_recovery"},409);
   if(isOffer(action))return auth?this.recordOrigin(action,r,auth,body as Record<string,unknown>,w):json({error:"gateway_authorization_required"},402);
   if(action==="result" && w.proof){
    if(this.db.sql.exec("SELECT 1 FROM delivery_exceptions WHERE job=?",r.id).toArray().length)return json({id:r.id,status:"DELIVERY_EXCEPTION",...this.transitions(w),action:"Retain this job and payment evidence. Never resubmit payment."},409);
   }
   if(action==="result" && r.state!=="delivered_at_origin")return json({id:r.id,status:"awaiting_delivery_proof",...this.transitions(w),recovery:"Poll this free endpoint. Never resubmit payment."},202);
  }
  if(isOffer(action) && this.automated)return json({error:"armed_quote_required"},409);
  if(isOffer(action) && action!=="plan")return this.deliverAdditional(action,r,body as Record<string,unknown>,auth);
  if(r.state==="offer_quote"){
   const f=JSON.parse(r.receipt!);
   if(action==="status")return json({id:r.id,status:r.state,purchasable:!this.automated && this.extraOpen(f.offer,r.id,r.owner),offer:f.offer,scopeSha256:f.scopeSha256,resultSha256:f.resultSha256,expiresAt:r.expires});
   return json({error:"not_delivered"},409);
  }
  if(r.state==="delegate"){
    if(action==="status" || action==="result")return this.projection(r);
    if(action==="clarify"){
      const p=await this.projection(r).json() as {status:string;result:ReturnType<typeof delegationView>};
      if(p.status==="researching" || p.status==="accepted")return json({error:"research_pending"},409);
      return this.invitation(this.one("owner",owner)!,body.field,p.result.plan);
    }
    return json({error:"wrong_job_scope"},409);
  }
  if(action==="status"){
   const stored=r.receipt?JSON.parse(r.receipt):null;
   const purchasable=r.state==="eligible" && stored?.terms===quotedTerms && purchaseEnabled(this.env.COMMERCIAL_ENABLED,this.env.QUALIFICATION_JOB_ID,r.id);
   return json({id:r.id,status:r.state,purchasable,resultSha256:stored?.resultSha256,policy:stored?.policy??policy,settlement:r.settled?"seller_verified":"unverified",expiresAt:r.expires});
  }
  if(action==="plan"){
   if(!auth)return json({error:"gateway_authorization_required"},402);
   if(r.state!=="eligible")return json({error:"already_executed",action:"use_free_result"},409);
   if(Object.keys(body).some(k=>k!=="id"))return json({error:"checkout_accepts_only_job_id"},400);
   if(!r.receipt)return json({error:"refresh_free_preflight"},409);
   const frozen=JSON.parse(r.receipt);
   if(frozen.terms!==quotedTerms)return json({error:"quote_terms_changed",action:"start_new_free_preflight"},409);
   const deliveryToken=crypto.randomUUID()+crypto.randomUUID();
   const delivery=await sha(deliveryToken);
   const receipt={...this.deliveryInfo("plan",r.id,frozen.result),offer:"plan",releaseRevision:(this.env as unknown as {RELEASE?:{id:string}}).RELEASE?.id??sourceLock.sha256,id:r.id,executedAt:new Date().toISOString(),release:release.version,sourceSha256:sourceLock.sha256,quotedSourceSha256:frozen.quotedSourceSha256,resultSha256:frozen.resultSha256,originAuthorization:"verified",buyerAuthorizationCommitment:auth.buyerCommitment,settlement:"unverified",result:frozen.result};
   return this.db.transactionSync(()=>{
    const current=this.one("owner",owner);
    if(current?.id!==r.id || current.state!=="eligible" || auth.expires<=Date.now() || this.db.sql.exec("SELECT digest FROM used WHERE digest=?",auth.authorization).toArray().length)return json({error:"consumed_or_expired",action:"use_free_result"},409);
    this.db.sql.exec("INSERT INTO used VALUES(?,?)",auth.authorization,auth.expires);
    this.db.sql.exec("UPDATE orders SET state='delivered_at_origin',receipt=?,delivery=?,expires=? WHERE id=?",JSON.stringify(receipt),delivery,Date.now()+ttl,r.id);
    const delivered=json({...receipt,deliveryToken});
    delivered.headers.set("BNI-Delivery-Token",deliveryToken);
    return delivered;
   });
  }
  if(r.state!=="delivered_at_origin" || !r.receipt)return json({error:"not_delivered"},409);
  const grant=typeof body.deliveryToken==="string" && body.deliveryToken.length<160 && await sha(body.deliveryToken)===r.delivery;
  if(!grant && !r.settled)return json({id:r.id,status:"awaiting_delivery_proof",recovery:"Supply the delivery token if available. Otherwise poll free status for settlement reconciliation. Do not pay again."},202);
  if(action==="share-result"){
   const token=crypto.randomUUID().replaceAll("-","")+crypto.randomUUID().replaceAll("-","");
   const expires=Math.min(r.expires,Date.now()+900000);
   const digest=await sha(token);
   this.db.sql.exec("INSERT OR REPLACE INTO shares(job,digest,expires) VALUES(?,?,?)",r.id,digest,expires);
   return json({token,expiresAt:expires,scope:"Read the original purchased result for 15 minutes. Issuing a new share invalidates the old one."});
  }
  if(action==="result"){
   const original=JSON.parse(r.receipt);
   // A human adjustment is a new projection. Preserve the purchased result and its digest.
   const adjusted=(!original.offer || original.offer==="plan") && r.answer && r.field?this.adjusted(JSON.parse(r.data),r.field,r.answer,Date.parse(original.executedAt)):null;
   let readProof:{readToken:string;readPurpose:string}|undefined;
   if(original.deliveryMode===finalizedDelivery && w?.proof){
    this.db.sql.exec("INSERT OR IGNORE INTO delivery_reads VALUES(?,?,?)",r.id,crypto.randomUUID(),crypto.randomUUID());
    const tokens=this.db.sql.exec("SELECT first,second FROM delivery_reads WHERE job=?",r.id).one();
    const confirmed=this.db.sql.exec("SELECT original FROM qualification_observations WHERE job=?",r.id).toArray()[0]?.original;
    readProof={readToken:String(confirmed?tokens.second:tokens.first),readPurpose:confirmed?"recovery":"delivery"};
   }
   return json({...original,...readProof,...(w?this.transitions(w):{}),settlement:w?original.settlement:(r.settled?"seller_verified":"unverified"),adjusted:adjusted?{result:adjusted,sha256:await sha(JSON.stringify(adjusted))}:null});
  }
  if(action==="clarify"){
   if(JSON.parse(r.receipt).offer && JSON.parse(r.receipt).offer!=="plan")return json({error:"paid_assessment_is_immutable",action:"use_free_delegation"},409);
   return this.invitation(this.one("owner",owner)!,body.field,JSON.parse(r.receipt).result.plan);
  }
  return json({error:"unknown_operation"},404);
 }
 private adjusted(input:PlanInput,field:string,answer:string,time:number){
   this.applyAnswer(input,field,answer);
   return assess(input,time);
 }
 private applyAnswer(input:PlanInput,field:string,answer:string){
   if(/^\d+$/.test(answer))input.inventory[field]=Number(answer);
   else if(answer==="yes")input.tools=[...new Set([...input.tools,field])];
   else input.tools=input.tools.filter(t=>t!==field);
 }
 human(chat:string,text:string){
  const m=/^(SHARE|CONFIRM) ((?:p-)?[a-f0-9]{24})(?: (yes|no|\d{1,2}))?$/i.exec(text.trim());
  if(!m)return "Use the connection reference from your readiness job to review the question.";
  return this.db.transactionSync(()=>{
   const r=this.one("code",m[2]!.toLowerCase());
   if(!r || !r.field || r.chat && r.chat!==chat || !this.db.sql.exec("SELECT 1 AS live FROM connections WHERE job=? AND revoked=0 AND expires>?",r.id,Date.now()).toArray().length)return "This connection is unavailable.";
   if(m[1]!.toUpperCase()==="SHARE" && !m[3]){
    this.db.sql.exec("UPDATE orders SET chat=? WHERE id=?",chat,r.id);
    const question=/^[A-Z0-9]+$/.test(r.field)?"How many "+r.field+" batteries are available for these products (0–99)?":"Do you have access to a "+r.field+"?";
    return "Job "+r.id.slice(0,8)+". "+question+" To share only this answer with the requesting machine, text CONFIRM "+r.code+" followed by your answer. Ignore to decline.";
   }
   const answer=m[3]?.toLowerCase();
   if(m[1]!.toUpperCase()!=="CONFIRM" || !r.chat || !answer || (/^[A-Z0-9]+$/.test(r.field)?!/^\d{1,2}$/.test(answer):!["yes","no"].includes(answer)))return "Review the invitation with SHARE before confirming the requested answer.";
   if(r.answer && r.answer!==answer)return "This job already received its answer.";
   this.db.sql.exec("UPDATE orders SET answer=? WHERE id=?",answer,r.id);
   return "Your answer was shared with that job. Your private household list stays separate.";
  });
 }
 revoke(chat:string){this.db.transactionSync(()=>{
   this.db.sql.exec("UPDATE connections SET revoked=1 WHERE job IN (SELECT id FROM orders WHERE chat=?)",chat);
   this.db.sql.exec("UPDATE orders SET code=NULL,chat=NULL,field=NULL,answer=NULL WHERE chat=?",chat);
 });}
 // Older internal callers may compare known receipts. Only the finalized-event watcher writes settlement.
 reconcile(id:string,transaction:string){
  const row=this.one("id",id);
  if(!/^0x[a-f0-9]{64}$/.test(transaction) || !row?.settled || row.settled!==transaction)throw Error("independent_finality_required");
 }
}
