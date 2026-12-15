import {finalizedHead,scan,type Watch} from "./settlement";
import {acceptingOffers} from "./availability";
import {canonicalScope,isOffer,offerTerms,qualificationOpen,servicePolicy,type Offer} from "./offers";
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
  db.sql.exec("CREATE TABLE IF NOT EXISTS used(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
 }
 publicTotals(){
   const rows=this.db.sql.exec("SELECT offer,fulfilled FROM settlement_counts WHERE fulfilled>=10 ORDER BY offer").toArray();
   return {network:"eip155:8453",asset:"USDC",finality:"finalized",minimumPublishedCohort:10,offers:rows,technicalQualifications:this.db.sql.exec("SELECT record FROM public_settlements ORDER BY rowid DESC LIMIT 100").toArray().map(r=>JSON.parse(String(r.record))),historicalEvidence:"https://batteries.kinganlogic.com/evidence/commercial-purchase.json"};
 }
 private watch(id:string){return this.db.sql.exec("SELECT * FROM payment_watch WHERE job=?",id).toArray()[0] as unknown as Watch|undefined;}
 nextWatch(){return this.db.sql.exec("SELECT min(due) AS due FROM payment_watch WHERE due IS NOT NULL").one().due;}
 private get automated(){return this.env.SETTLEMENT_MODE==="finalized-base-v1";}
 private transitions(w:Watch){
  return {authorization:w.origin?"AUTHORIZED":null,execution:w.origin?"ORIGIN_EXECUTED":null,
   financial:w.proof?"SETTLEMENT_VERIFIED":"SETTLEMENT_PENDING",baseFinality:w.proof?"finalized":"pending",gatewaySettlement:"not_observed_at_origin",delivery:w.observation,
   settlementReceipt:w.proof?JSON.parse(w.proof):null,requiresReview:!!w.proof && !w.origin && Date.now()>w.quote_until};
 }
 async arm(id:string){
   if(this.watch(id))return;
   const row=this.one("id",id);
   if(!row || row.state!=="offer_quote")throw Error("quote_unavailable");
   const f=JSON.parse(row.receipt!);
   const head=await finalizedHead();
   this.db.transactionSync(()=>{
    const current=this.one("id",id);
    if(!current || current.receipt!==row.receipt)throw Error("quote_changed");
    this.db.sql.exec("INSERT INTO payment_watch(job,payer,nonce,amount,cursor,quote_until,due) VALUES(?,?,?,?,?,?,?) ON CONFLICT(job) DO NOTHING",id,f.payer,f.nonce,f.purchaseTerms.price.amount,head.height,row.expires,Date.now()+30000);
   });
 }
 private complete(w:Watch){
   if(!w.origin || !w.proof)return;
   const r=this.one("id",w.job);
   if(!r || r.state==="delivered_at_origin")return;
   const origin=JSON.parse(w.origin),f=JSON.parse(r.receipt!),now=Date.now(),proof=JSON.parse(w.proof);
   const receipt={...this.deliveryInfo(f.offer,r.id,f.result),id:r.id,offer:f.offer,releaseRevision:origin.revision,policy:servicePolicy(f.offer),
    purchaseTerms:f.purchaseTerms,scopeSha256:f.scopeSha256,executedAt:origin.at,release:origin.release,sourceSha256:origin.source,
    quotedSourceSha256:f.quotedSourceSha256,resultSha256:f.resultSha256,originAuthorization:"verified",buyerAuthorizationCommitment:origin.commitment,
    settlement:"seller_verified",result:f.result};
   this.db.sql.exec("INSERT INTO settlement_counts VALUES(?,1) ON CONFLICT(offer) DO UPDATE SET fulfilled=fulfilled+1",f.offer);
   this.db.sql.exec("UPDATE orders SET state='delivered_at_origin',receipt=?,settled=?,expires=? WHERE id=?",JSON.stringify(receipt),proof.transaction,now+ttl,r.id);
 }
 private deliveryInfo(offer:Offer,id:string,result:Record<string,unknown>){
   return {schemaVersion:"bni-purchased-result-1",operation:offerTerms(offer).operation,limitations:result.limitations,
    provenance:offer==="catalog"?"/result/records":offer==="manual"?"/result/record":offer==="resolve"?"/result/findings":"/result/evidence",
    recovery:{method:"POST",url:"https://batteries.kinganlogic.com/readiness/api/v1/result",body:{id},authorization:"same purchase-scoped bearer",retentionSeconds:86400}};
 }
 async advanceSettlement(){
  const due=this.db.sql.exec("SELECT * FROM payment_watch WHERE due<=? ORDER BY due LIMIT 3",Date.now()).toArray() as unknown as Watch[];
  for(const w of due){
   try{
    const outcome=await scan(w);
    this.db.transactionSync(()=>{
     const live=this.watch(w.job);if(!live || live.proof || live.cursor!==w.cursor)return;
     if(outcome.proof){
      this.db.sql.exec("UPDATE payment_watch SET proof=?,tx=?,due=NULL,last_error=NULL WHERE job=?",JSON.stringify(outcome.proof),outcome.proof.transaction,w.job);
      this.complete(this.watch(w.job)!);
     }else if(outcome.expired){
      this.db.sql.exec("UPDATE payment_watch SET cursor=?,due=NULL,last_error='no_finalized_authorization_before_expiry' WHERE job=?",outcome.next,w.job);
     }else this.db.sql.exec("UPDATE payment_watch SET cursor=?,due=?,attempts=0,last_error=NULL WHERE job=?",outcome.next,Date.now()+30000,w.job);
    });
   }catch(e){
    const reason=e instanceof Error && /^[a-z_]+$/.test(e.message)?e.message:"base_read_incomplete";
    this.db.sql.exec("UPDATE payment_watch SET last_error=?,attempts=attempts+1,due=? WHERE job=? AND proof IS NULL",reason,Date.now()+Math.min(600000,10000*2**Math.min(w.attempts,6)),w.job);
   }
  }
 }
 private async recordOrigin(action:Offer,r:RecordRow,auth:GatewayAuthorization,input:Record<string,unknown>,w:Watch){
  const f=JSON.parse(r.receipt!),b=auth.buyer,now=Date.now(),revision=(this.env as unknown as {RELEASE?:{id:string}}).RELEASE?.id;
  if(!revision || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(revision))return json({error:"release_identity_unavailable"},503);
  if(Object.keys(input).length!==1 || input.id!==r.id || !b || now>=auth.expires || now>=w.quote_until || now>=b.validUntil || b.validUntil>w.quote_until ||
   b.nonce!==w.nonce || b.payer!==w.payer || w.origin || r.state!=="offer_quote" || action!==f.offer ||
   !this.extraOpen(action,r.id,r.owner) || canonicalScope(f.purchaseTerms)!==canonicalScope(offerTerms(action)))return json({error:"purchase_or_authorization_mismatch"},403);
  const deliveryToken=crypto.randomUUID()+crypto.randomUUID(),token=await sha(deliveryToken);
  return this.db.transactionSync(()=>{
   const latest=this.watch(r.id),ts=Date.now();
   if(!latest||latest.origin || ts>=Math.min(auth.expires,b.validUntil,w.quote_until) || this.db.sql.exec("SELECT 1 FROM used WHERE digest IN (?,?)",auth.authorization,b.commitment).toArray().length)return json({error:"consumed_or_expired"},409);
   this.db.sql.exec("INSERT INTO used VALUES(?,?),(?,?)",auth.authorization,auth.expires,b.commitment,b.validUntil);
   const execution={qualification:this.reviewing(action,r.owner),at:new Date(ts).toISOString(),revision,release:release.version,source:sourceLock.sha256,commitment:b.commitment,contextDigest:auth.authorization};
   this.db.sql.exec("UPDATE payment_watch SET origin=?,due=CASE WHEN proof IS NULL THEN ? ELSE NULL END WHERE job=?",JSON.stringify(execution),ts,r.id);
   this.db.sql.exec("UPDATE orders SET state='origin_executed',delivery=? WHERE id=?",token,r.id);
   const saved=this.watch(r.id)!;
   this.complete(saved);
   if(!saved.proof)return json({id:r.id,status:"awaiting_delivery_proof",...this.transitions(saved),recovery:"Poll free status and result with the same bearer. Never repeat payment."},202);
   const response=json({...JSON.parse(this.one("id",r.id)!.receipt!),deliveryToken,...this.transitions(saved)});
   response.headers.set("BNI-Delivery-Token",deliveryToken);return response;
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
 private one(where:string,key:string){return this.db.sql.exec("SELECT * FROM orders WHERE "+where+"=? AND (expires>? OR id IN (SELECT job FROM payment_watch WHERE due IS NOT NULL OR (origin IS NOT NULL OR proof IS NOT NULL) AND job IN (SELECT id FROM orders WHERE state<>'delivered_at_origin')))",key,Date.now()).toArray()[0] as unknown as RecordRow|undefined;}
 clean(){this.db.sql.exec("DELETE FROM connections WHERE job NOT IN (SELECT id FROM orders WHERE expires>?)",Date.now());this.db.sql.exec("DELETE FROM shares WHERE expires<=?",Date.now());this.db.sql.exec("DELETE FROM research WHERE expires<=?",Date.now());this.db.sql.exec("DELETE FROM orders WHERE expires<=? AND id NOT IN (SELECT job FROM payment_watch WHERE due IS NOT NULL OR (origin IS NOT NULL OR proof IS NOT NULL) AND job IN (SELECT id FROM orders WHERE state<>'delivered_at_origin'))",Date.now());this.db.sql.exec("DELETE FROM payment_watch WHERE job NOT IN (SELECT id FROM orders)");this.db.sql.exec("DELETE FROM qualification_observations WHERE job NOT IN (SELECT id FROM orders)");this.db.sql.exec("DELETE FROM used WHERE expires<=?",Date.now());}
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
   if(Number(this.db.sql.exec("SELECT count(*) AS n FROM orders").one().n)>=120)return json({error:"capacity"},429);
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
 private extraOpen(offer:Offer,id:string,owner:string){
   if(offer==="plan")return this.automated && purchaseEnabled(this.env.COMMERCIAL_ENABLED,this.env.QUALIFICATION_JOB_ID,id);
   return acceptingOffers(this.env).some(row=>row.id===offer) || (this.reviewing(offer,owner) && (this.env.GATEWAY_BOUND_OFFERS??"").split(",").map(s=>s.trim()).includes(offer) && qualificationOpen(this.env.EXTRA_CHECKOUT,this.env.QUALIFICATION_OFFER,this.env.EXTRA_JOB_ID,offer,id));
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
   if(selected!=="plan" && !this.reviewing(selected,owner) && !acceptingOffers(this.env).some(row=>row.id===selected))
     return json({error:"invalid_scope"},400);
   const earlier=this.one("owner",owner);
   if(earlier && earlier.data!==encoded)return json({error:"intent_already_bound"},409);
   const describe=(row:RecordRow)=>{
    const f=JSON.parse(row.receipt!);
    return json({id:row.id,eligible:true,purchasable:row.state==="offer_quote" && row.expires>Date.now() && this.extraOpen(f.offer,row.id,row.owner),status:row.state,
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
   const frozen=JSON.stringify({offer:staged.offer,purchaseTerms,scopeSha256,resultSha256,result:staged.result,nonce,payer:payerAddress,quotedSourceSha256:sourceLock.sha256});
   return this.db.transactionSync(()=>{
    const row=this.one("owner",owner);
    if(row)return row.data===encoded?describe(row):json({error:"intent_already_bound"},409);
    if(staged.expires<=Date.now())return json({error:"quote_expired"},409);
    if(Number(this.db.sql.exec("SELECT count(*) AS n FROM orders").one().n)>=120)return json({error:"capacity"},429);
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
      if(Number(this.db.sql.exec("SELECT count(*) AS n FROM orders").one().n)>=120)return json({error:"capacity"},429);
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
  if(!r || body?.id!==r.id)return json({error:"unknown_job"},404);
  const w=this.watch(r.id);
  if(w){
   if(action==="status")return json({id:r.id,status:r.state,resultSha256:JSON.parse(r.receipt!).resultSha256,purchasable:r.state==="offer_quote" && w.quote_until>Date.now() && this.extraOpen(JSON.parse(r.receipt!).offer,r.id,r.owner),...this.transitions(w),exception:this.db.sql.exec("SELECT last_error FROM payment_watch WHERE job=?",r.id).one().last_error});
   if(action==="delivery-observation"){
    const v=input as {resultSha256?:string;observation?:string;publishQualification?:boolean};
    if(!["BUYER_DELIVERY_CONFIRMED","DELIVERY_RECOVERED","DELIVERY_EXCEPTION"].includes(v.observation??"") || v.resultSha256!==JSON.parse(r.receipt!).resultSha256 || (!w.origin && !w.proof) || (v.observation!=="DELIVERY_EXCEPTION" && r.state!=="delivered_at_origin"))return json({error:"invalid_observation"},409);
    this.db.transactionSync(()=>{
    this.db.sql.exec("UPDATE payment_watch SET observation=? WHERE job=? AND (observation IS NULL OR observation='DELIVERY_EXCEPTION' OR ?='DELIVERY_RECOVERED')",v.observation!,r.id,v.observation!);
     this.db.sql.exec("INSERT INTO qualification_observations(job,original,recovered,publish) VALUES(?,?,?,?) ON CONFLICT(job) DO UPDATE SET original=max(original,excluded.original),recovered=max(recovered,excluded.recovered),publish=max(publish,excluded.publish)",r.id,Number(v.observation==="BUYER_DELIVERY_CONFIRMED"),Number(v.observation==="DELIVERY_RECOVERED"),Number(v.publishQualification===true));
     const observations=this.db.sql.exec("SELECT original,recovered,publish FROM qualification_observations WHERE job=?",r.id).one();
     if(w.proof && w.origin && JSON.parse(w.origin).qualification && observations.original && observations.recovered && observations.publish){
      const proof=JSON.parse(w.proof),receipt=JSON.parse(r.receipt!);
      const evidence={offer:receipt.offer,operation:receipt.operation,releaseRevision:receipt.releaseRevision,network:proof.network,asset:proof.asset,
       amount:proof.amount,transaction:proof.transaction,blockHash:proof.blockHash,blockNumber:proof.blockNumber,transferLogIndex:proof.transferLogIndex,
       authorizationLogIndex:proof.authorizationLogIndex,finality:"finalized",deliveryEvidence:"buyer attested original and recovered product",explorer:"https://basescan.org/tx/"+proof.transaction};
      this.db.sql.exec("INSERT OR IGNORE INTO public_settlements(tx,record) VALUES(?,?)",proof.transaction,JSON.stringify(evidence));
     }
    });
    return json({id:r.id,...this.transitions(this.watch(r.id)!)});
   }
   if(isOffer(action))return auth?this.recordOrigin(action,r,auth,body as Record<string,unknown>,w):json({error:"gateway_authorization_required"},402);
   if(action==="result" && r.state!=="delivered_at_origin")return json({id:r.id,status:"awaiting_delivery_proof",...this.transitions(w),recovery:"Poll this free endpoint. Never resubmit payment."},202);
  }
  if(isOffer(action) && this.automated)return json({error:"armed_quote_required"},409);
  if(isOffer(action) && action!=="plan")return this.deliverAdditional(action,r,body as Record<string,unknown>,auth);
  if(r.state==="offer_quote"){
   const f=JSON.parse(r.receipt!);
   if(action==="status")return json({id:r.id,status:r.state,purchasable:this.extraOpen(f.offer,r.id,r.owner),offer:f.offer,scopeSha256:f.scopeSha256,resultSha256:f.resultSha256,expiresAt:r.expires});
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
   return json({...original,...(w?this.transitions(w):{}),settlement:r.settled?"seller_verified":"unverified",adjusted:adjusted?{result:adjusted,sha256:await sha(JSON.stringify(adjusted))}:null});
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
