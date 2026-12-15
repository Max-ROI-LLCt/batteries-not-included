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
  db.sql.exec("CREATE TABLE IF NOT EXISTS used(digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
 }
 private one(where:string,key:string){return this.db.sql.exec("SELECT * FROM orders WHERE "+where+"=? AND expires>?",key,Date.now()).toArray()[0] as unknown as RecordRow|undefined;}
 clean(){this.db.sql.exec("DELETE FROM connections WHERE job NOT IN (SELECT id FROM orders WHERE expires>?)",Date.now());this.db.sql.exec("DELETE FROM shares WHERE expires<=?",Date.now());this.db.sql.exec("DELETE FROM research WHERE expires<=?",Date.now());this.db.sql.exec("DELETE FROM orders WHERE expires<=?",Date.now());this.db.sql.exec("DELETE FROM used WHERE expires<=?",Date.now());}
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
 async execute(action:string,owner:string,input:unknown,auth?:GatewayAuthorization){
  this.clean();
  if(action==="delegate")return this.delegate(owner,input);
  if(action==="shared-result"){
    const row=this.db.sql.exec("SELECT receipt FROM orders JOIN shares ON job=id WHERE shares.digest=? AND shares.expires>? AND orders.expires>?",owner,Date.now(),Date.now()).toArray()[0];
    if(typeof row?.receipt!=="string")return json({error:"share_unavailable"},404);
    const r=JSON.parse(row.receipt);
    return json({scope:"original purchased result only",result:r.result,resultSha256:r.resultSha256});
  }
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
   return json({id:r.id,status:r.state,purchasable,resultSha256:stored?.resultSha256,policy,settlement:r.settled?"seller_verified":"unverified",expiresAt:r.expires});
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
   const receipt={id:r.id,executedAt:new Date().toISOString(),release:release.version,sourceSha256:sourceLock.sha256,quotedSourceSha256:frozen.quotedSourceSha256,resultSha256:frozen.resultSha256,originAuthorization:"verified",buyerAuthorizationCommitment:auth.buyerCommitment,settlement:"unverified",result:frozen.result};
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
  if(!grant && !r.settled)return json({id:r.id,status:"awaiting_delivery_proof",recovery:"Supply the delivery token or contact support with the job ID and transaction reference for settlement reconciliation. Do not pay again."},202);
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
   const adjusted=r.answer && r.field?this.adjusted(JSON.parse(r.data),r.field,r.answer,Date.parse(original.executedAt)):null;
   return json({...original,settlement:r.settled?"seller_verified":"unverified",adjusted:adjusted?{result:adjusted,sha256:await sha(JSON.stringify(adjusted))}:null});
  }
  if(action==="clarify"){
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
 // Invoked only via a private operator binding after matching the gateway record, recipient,
 // final chain receipt, exact amount and job. No public route accepts a caller's transaction claim.
 reconcile(id:string,transaction:string){if(!/^0x[a-f0-9]{64}$/.test(transaction))throw Error("Invalid settlement reference");
  this.db.sql.exec("UPDATE orders SET settled=? WHERE id=? AND state='delivered_at_origin' AND settled IS NULL AND expires>?",transaction,id,Date.now());}
}
