// Node 22+. Every network operation names its destination; fetch never follows a redirect.
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {capture,deliveryAttempt} from './capture.mjs';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {openSync,closeSync,linkSync,unlinkSync,writeFileSync,readFileSync,fsyncSync,mkdirSync,renameSync,lstatSync,existsSync} from 'node:fs';
import path from 'node:path';
import {privateKeyToAccount} from 'viem/accounts';
import {isAddress} from 'viem';
import {verifyWalletAuthorization} from './wallet-verifier.mjs';
import {PaymentRequiredV2Schema} from '@x402/core/schemas';
import {decodePaymentRequiredHeader,encodePaymentSignatureHeader,decodePaymentResponseHeader} from '@x402/core/http';
import {createQuotePayload} from './quote-scheme.mjs';
import scopes from '../scopes.json' with {type:'json'};
import offers from '../offers.json' with {type:'json'};

const origin='https://batteries.kinganlogic.com', base=origin+'/readiness/api/v1/';
const receiver='0x22cf7241E3e24ed0d22d710C86a497084da625cd';
const hash=s=>createHash('sha256').update(s).digest('hex');
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':
 v!==null&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const [cmd,dirArg,x,y]=process.argv.slice(2);
assert(dirArg,'Expected command and a buyer-private job directory');
const dir=path.resolve(dirArg),file=n=>path.join(dir,n);
function privatePath(p,wantDir=false){
 const st=lstatSync(p);assert((wantDir?st.isDirectory():st.isFile())&&st.uid===process.getuid()&&(st.mode&0o077)===0,'Use an owner-only directory or regular file');
}
function load(n){privatePath(file(n));return JSON.parse(readFileSync(file(n),'utf8'))}
function save(n,v){
 const temp=file('.write-'+randomUUID()),fd=openSync(temp,'wx',0o600);
 try{
  try{writeFileSync(fd,JSON.stringify(v,null,2)+'\n');fsyncSync(fd)}finally{closeSync(fd)}
  linkSync(temp,file(n));
  const parent=openSync(path.dirname(file(n)),'r');try{fsyncSync(parent)}finally{closeSync(parent)}
 }finally{unlinkSync(temp)}
}
const revisionId=value=>typeof value==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
function checkReview(review,j,q,attempt,revision){
 const expected={job:q.id,payer:j.payer,offer:j.offer,oldRevision:attempt.revision,revision,nonce:q.authorizationNonce,
  scopeSha256:q.scopeSha256,resultSha256:q.resultSha256,amount:q.terms.price.amount,maxExtraBuyerFeeAtomic:"0",expiresAt:q.expiresAt};
 assert(revisionId(revision) && revisionId(attempt.revision) && attempt.job===q.id && attempt.nonce===q.authorizationNonce);
 for(const [k,v] of Object.entries(expected))assert.deepEqual(review[k],v,"Release review mismatch: "+k);
 assert(review.approvedBy?.trim() && Number.isFinite(Date.parse(review.approvedAtUtc)) &&
  Date.parse(review.approvedAtUtc)<=Date.now() && Date.parse(review.approvedAtUtc)<q.expiresAt,"Invalid release review time");
 return review;
}
function verifyDeliveryRevision(j,q,receipt){
 const attempt=load("attempt.json"),revision=receipt.releaseRevision;
 assert(revisionId(revision));
 if(revision===attempt.revision)return;
 assert(receipt.originAuthorization==="verified","Chain-only recovery must correspond to the original frozen revision");
 const record=checkReview(load("release-review-"+revision+".json"),j,q,attempt,revision);
 assert(Date.parse(record.approvedAtUtc)<=Date.parse(receipt.executedAt),"Release review must precede origin execution");
}
function maybe(n){return existsSync(file(n))?load(n):null}
const utc=()=>new Date().toISOString();
async function request(action,input,key,policy,signature){
 const target=base+action;
 const headers={'content-type':'application/json',accept:'application/json','accept-encoding':'identity',authorization:'Bearer '+key};
 if(policy)headers['BNI-Policy']=policy;
 if(signature)headers['PAYMENT-SIGNATURE']=signature;
 return fetch(target,{method:'POST',headers,body:JSON.stringify(input),redirect:'error',signal:AbortSignal.timeout(25000)});
}
async function freeResponse(action,input,key){
 assert(['preflight','new-order','submission-intent','status','result','delivery-observation'].includes(action));
 for(let attempt=0;;attempt++){
  try{
   const res=await request(action,input,key);
   assert(!['payment-required','payment-response','payment-settlement'].some(h=>res.headers.has(h)),'Free path unexpectedly involved payment');
   if(res.status<500 || attempt===3)return res;
   await res.body?.cancel();
  }catch(e){if(e.name==='AssertionError' || attempt===3)throw e;}
  await new Promise(resolve=>setTimeout(resolve,500*2**attempt));
 }
}
async function free(action,input,key){
 const res=await freeResponse(action,input,key);
 return {http:res.status,at:utc(),data:await res.json()};
}
async function challenge(j,q){
 const res=await request(j.offer,{id:q.id},j.bearer,q.policy);
 assert(res.status===402&&!res.headers.has('payment-response')&&!res.headers.has('payment-settlement'),'Unexpected unpaid HTTP outcome');
 const encoded=res.headers.get('payment-required');assert(encoded,'Missing PAYMENT-REQUIRED');
 const d=decodePaymentRequiredHeader(encoded);PaymentRequiredV2Schema.parse(d);
 await res.body?.cancel();return {decoded:d,encoded};
}
async function version(){
 const res=await fetch(origin+'/readiness/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert(res.ok);return (await res.json()).workerVersionId;
}
function quoteOK(j,q){
 assert(q.eligible===true&&q.purchasable===true&&q.terms?.id===j.offer&&q.status==='offer_quote','Free quote unavailable, closed or redirected to a different offer');
 assert(q.scopeSha256===hash(canonical(j.input))&&q.expiresAt>Date.now()+5000,'Frozen scope or expiration differs');
}
async function review(j,q,d){
 quoteOK(j,q);
 let intent;
 const stop=Error('offline typed-data inspection');
 try{await createQuotePayload(d,q,j.offer,{address:j.payer,signTypedData:async v=>{intent=v;throw stop}})}
 catch(e){if(e!==stop)throw e}
 assert(intent,'Wallet adapter did not reach the expected signing instruction');
 return intent;
}
async function balance(j){
 const value=process.env.BNI_BASE_RPC||'https://mainnet.base.org',url=new URL(value);
 assert(url.protocol==='https:'&&!url.username&&!url.password);
 async function rpc(method,params){
  const r=await fetch(url,{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),signal:AbortSignal.timeout(12000)});
  assert(r.ok);const body=await r.json();assert(body.result);return body.result;
 }
 assert(BigInt(await rpc('eth_chainId',[]))===8453n);
 const data='0x70a08231'+j.payer.slice(2).padStart(64,'0');
 assert(BigInt(await rpc('eth_call',[{to:'0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',data},'latest']))>=BigInt(offers[j.offer].atomic),'Insufficient native Base USDC');
 return await rpc('eth_blockNumber',[]);
}
const root=fileURLToPath(new URL('../',import.meta.url));
const python=process.env.BNI_BUYER_PYTHON||(existsSync(path.join(root,'.venv/bin/python'))?path.join(root,'.venv/bin/python'):'python3');
function verifyContent(j,q,body){
 assert(body?.id===q.id && body.offer===j.offer && body.resultSha256===q.resultSha256 && hash(JSON.stringify(body.result))===q.resultSha256);
 const record={offer:j.offer,payer:j.payer,quote:q,origin:body,recovery:body};
 execFileSync(python,[path.join(root,'check-delivery.py'),'-'],{input:JSON.stringify(record),stdio:['pipe','pipe','pipe']});
}
async function observe(j,q,observation,detail={}){
 const resp=await free('delivery-observation',{id:q.id,resultSha256:q.resultSha256,observation,...detail},j.bearer);
 save('observation-'+randomUUID()+'.json',resp);assert.equal(resp.http,200,'Observation was not recorded');
}
// Both authenticated reads have their own immutable raw bytes and transport measurements.
async function fulfillFinalized(j,q,follow){
 assert(maybe('attempt.json'),'No recorded paid attempt');
 const deadline=Date.now()+(follow?35*60*1000:0);
 do{
  const state=await free('status',{id:q.id},j.bearer);save('status-'+randomUUID()+'.json',state);
  if(state.http===200 && state.data.status==="original_attempt_closed_unpaid"){
   const proof=state.data.settlementResolution;
   assert(proof?.state==="unused_after_quote_expiry" && proof.time>=q.expiresAt && /^0x[0-9a-f]{64}$/i.test(proof.hash),"Missing terminal nonpayment evidence");
   if(!maybe("original-nonpayment.json"))save("original-nonpayment.json",state);
   console.log(JSON.stringify({status:state.data.status,settlementResolution:proof,originalAttemptLocked:true}));
   return false;
  }
  if(state.data.requiresReview)throw Error('Private delivery exception; retain the full journal.');
  if(state.http===200 && state.data.financial==='SETTLEMENT_VERIFIED' && state.data.status==='delivered_at_origin'){
   for(const phase of ['delivery','recovery']){
    if(maybe(phase+'.json')){
     if(phase==='delivery'){
      const saved=load('delivery.json');await observe(j,q,'BUYER_DELIVERY_CONFIRMED',{readToken:saved.readToken});
     }
     continue;
    }
    const sub=phase+'-'+randomUUID();mkdirSync(file(sub),{mode:0o700});
    const result=await freeResponse('result',{id:q.id},j.bearer);
    const body=await capture(result,file(sub),(name,data)=>save(sub+'/'+name,data));
    verifyContent(j,q,body);
    assert.equal(body.deliveryMode,q.deliveryMode);assert.equal(body.financial,'SETTLEMENT_VERIFIED');
    verifyDeliveryRevision(j,q,body);
    if(body.originAuthorization==='verified')assert.equal(body.readPurpose,phase);
    if(phase==='delivery'){
     save('delivery.json',body);
     await observe(j,q,'BUYER_DELIVERY_CONFIRMED',{readToken:body.readToken});
    }else{
     assert.deepEqual(body.result,load('delivery.json').result);
     save('recovery.json',{http:200,at:utc(),data:body});
     await observe(j,q,'DELIVERY_RECOVERED',{readToken:body.readToken});
    }
   }
   console.log('Complete finalized product and second free retrieval saved and verified.');return true;
  }
  if(Date.now()>=deadline)break;
  await new Promise(resolve=>setTimeout(resolve,15000));
 }while(true);
 console.log('Settlement or delivery is pending. Resume finish using the same directory.');return false;
}
async function recover(j,q){
 let token;
 try{token=maybe('response.json')?.deliveryToken??maybe('delivery.json')?.deliveryToken}catch{/* A damaged private header journal can use bearer-only recovery. */}
 for(let i=0;i<3;i++){
  if(i)await new Promise(r=>setTimeout(r,2000*i));
  try{
   const status=await free('status',{id:q.id},j.bearer);
   save('status-'+randomUUID()+'.json',status);
   const resp=await free('result',{id:q.id,...(token?{deliveryToken:token}:{})},j.bearer);
   save('recover-'+randomUUID()+'.json',resp);
   if(resp.http!==200)continue;
   verifyContent(j,q,resp.data);
   if(!maybe('recovery.json'))save('recovery.json',resp);
   await observe(j,q,'DELIVERY_RECOVERED');
   console.log('Recovered complete committed product. Payment verification is separate.');return true;
  }catch{continue;}
 }
 console.error('Recovery pending. Keep this directory and resume the free recover command.');process.exitCode=2;return false;
}
async function dispatchSigned(j,q){
 const prepared=load("private-signed-payload.json");
 assert(prepared.id===q.id && q.deliveryMode==="finalized_nonce_v1");
 if(maybe("paid-post-started.json")){await fulfillFinalized(j,q,false);return;}
 assert(Date.now()<Math.min(q.expiresAt,prepared.validBefore*1000),"Signed instruction expired; use original status and recovery");
 const payloadSha256=hash(prepared.payment),commitment={id:q.id,nonce:q.authorizationNonce,payloadSha256,validBefore:prepared.validBefore};
 const saved=await free("submission-intent",commitment,j.bearer);
 assert(saved.http===200 && saved.data.id===q.id && saved.data.dispatch==="committed" && saved.data.payloadSha256===payloadSha256,"Free dispatch commitment unavailable; no paid POST sent");
 if(!maybe("dispatch-receipt.json"))save("dispatch-receipt.json",saved);
 // The exclusive marker is acquired before a network send and never removed.
 save("paid-post-started.json",{id:q.id,nonce:q.authorizationNonce,at:utc()});
 try{
  const res=await request(j.offer,{id:q.id,orderAuthorization:prepared.payment},j.bearer,q.policy,prepared.payment);
  save("paid-transport.json",{at:utc(),http:res.status,cfRay:res.headers.get("cf-ray"),gatewayReceiptPresent:res.headers.has("payment-response")});
  const accepted=await capture(res,dir,save,202);
  assert.equal(accepted.id,q.id);assert.equal(accepted.resultSha256,q.resultSha256);
  assert.equal(accepted.status,"accepted_for_settlement");assert(!accepted.result);
  save("accepted.json",accepted);console.log("Instruction accepted. Use finish for delivery and recovery.");
 }catch{
  console.error("Paid POST outcome ambiguous. The attempt is locked. Starting free recovery.");
  await fulfillFinalized(j,q,false);process.exitCode=2;
 }
}
async function main(){
 process.umask(0o077);
 if(cmd==='init'){
  assert(Object.hasOwn(scopes,x)&&isAddress(y)&&y.toLowerCase()!==receiver.toLowerCase(),'Use a supported offer and the buyer’s own public Base wallet address');
  mkdirSync(dir,{mode:0o700});privatePath(dir,true);
  const bearer=randomBytes(32).toString('hex'),payer=y.toLowerCase();
  save('job.json',{offer:x,payer,bearer,input:{...scopes[x],payer}});
  console.log(JSON.stringify({offer:x,payer,ownerSha256:hash(bearer)}));return;
 }
 privatePath(dir,true);const j=load('job.json');
 if(cmd==='preflight'){
  const attempt=await free('preflight',j.input,j.bearer);
  save('preflight-'+randomUUID()+'.json',attempt);
  const q=attempt.data;console.log(JSON.stringify({http:attempt.http,id:q.id,offer:q.terms?.id,eligible:q.eligible,purchasable:q.purchasable,error:q.error}));
  if(attempt.http===200&&q.id&&q.terms?.id===j.offer){
   const previous=maybe('original.json');
   if(previous && previous.id!==q.id){
    assert(previous.expiresAt<=Date.now() && q.purchasable && !maybe('attempt.json') && !maybe('authorization-fields.json'),'Another quote or prior payment exists. Recover that job.');
    const archive='expired-'+previous.id;mkdirSync(file(archive),{mode:0o700,recursive:true});
    for(const n of ['quote.json','challenge.json','approval-template.json','approval.json','original.json']){
     if(existsSync(file(n)))renameSync(file(n),file(archive+'/'+n));
    }
   }
   if(!maybe('original.json'))save('original.json',q);
   const old=load('original.json');for(const k of ['id','policy','scopeSha256','resultSha256','authorizationNonce','expiresAt'])assert.deepEqual(q[k],old[k]);
   assert.deepEqual(q.terms,old.terms);assert(q.scopeSha256===hash(canonical(j.input)));
   if(q.purchasable===true&&!maybe('quote.json')){quoteOK(j,q);save('quote.json',q)}
  }return;
 }
 const orig=load('original.json');
 if(cmd==="continue-dispatch"){assert(maybe("attempt.json") && maybe("private-signed-payload.json"));await dispatchSigned(j,orig);return;}
 if(cmd==="new-order"){
  assert(x && path.isAbsolute(x) && path.resolve(x)!==dir,"Supply a separate absolute job directory for this explicitly requested new purchase");
  const status=await free("status",{id:orig.id},j.bearer);
  assert(status.http===200 && status.data.status==="original_attempt_closed_unpaid" && status.data.settlementResolution?.state==="unused_after_quote_expiry",
   "Original attempt remains unresolved. Use its free recovery only.");
  if(!maybe("distinct-intent.json"))save("distinct-intent.json",{id:orig.id,requestId:randomUUID(),decision:"request_distinct_order_after_verified_nonpayment"});
  const intent=load("distinct-intent.json");
  assert.equal(intent.id,orig.id);
  const next=await free("new-order",intent,j.bearer);
  assert(next.http===200 && next.data.purchasable && next.data.id!==orig.id && next.data.authorizationNonce!==orig.authorizationNonce,"Distinct quote unavailable");
  assert.equal(next.data.scopeSha256,orig.scopeSha256);
  if(!existsSync(x))mkdirSync(x,{mode:0o700});privatePath(x,true);
  const target=path.join(x,"job.json");
  if(!existsSync(target))writeFileSync(target,JSON.stringify(j,null,2)+"\n",{mode:0o600,flag:"wx"});
  privatePath(target);assert.deepEqual(JSON.parse(readFileSync(target,"utf8")),j);
  console.log(JSON.stringify({newJob:next.data.id,previousJob:orig.id,expiresAt:next.data.expiresAt,directory:x,action:"Use free preflight and review in the new directory."}));return;
 }
 if(cmd==="review-release" || cmd==="import-release-review"){
  const attempt=load("attempt.json");
  let row;
  if(cmd==="import-release-review"){
   assert(path.isAbsolute(x),"Use the original private review file's absolute path");privatePath(x);
   row=JSON.parse(readFileSync(x,"utf8"));
  }else{
   assert(revisionId(x) && y?.trim(),"Supply the reviewed Worker revision and real approver name");
   assert.equal(await version(),x,"The running revision differs");
   assert(!maybe("paid-post-started.json") && !maybe("response.json") && !maybe("accepted.json"),"Existing submission evidence; use an authentic prior review or recovery");
   const state=await free("status",{id:orig.id},j.bearer);
   assert(state.http===200 && state.data.status==="offer_quote" && state.data.purchasable && !state.data.execution && state.data.financial!=="SETTLEMENT_VERIFIED");
   row={job:orig.id,payer:j.payer,offer:j.offer,oldRevision:attempt.revision,revision:x,nonce:orig.authorizationNonce,
    scopeSha256:orig.scopeSha256,resultSha256:orig.resultSha256,amount:orig.terms.price.amount,maxExtraBuyerFeeAtomic:"0",expiresAt:orig.expiresAt,approvedBy:y,approvedAtUtc:utc()};
  }
  checkReview(row,j,orig,attempt,row.revision);
  const target="release-review-"+row.revision+".json";
  if(maybe(target))checkReview(load(target),j,orig,attempt,row.revision);else save(target,row);
  console.log("Reviewed delivery revision recorded alongside the original attempt. No wallet or paid request.");return;
 }
 if(cmd==='finish'||cmd==='recover'||(cmd==='submit'&&existsSync(file('attempt.json')))){
  if(orig.deliveryMode==='finalized_nonce_v1'){
   const complete=await fulfillFinalized(j,orig,cmd==='finish');if(!complete)process.exitCode=2;
  }else await recover(j,orig);
  return;
 }
 if(cmd==='status'){
  const receipt=maybe('delivery.json'),h=maybe('response.json');
  const token=h?.deliveryToken||receipt?.deliveryToken;
  const obs=await free(cmd==='status'?'status':'result',{id:orig.id,...(cmd==='recover'&&token?{deliveryToken:token}:{})},j.bearer);
  save(cmd+'-'+randomUUID()+'.json',obs);console.log(JSON.stringify({http:obs.http,status:obs.data.status,error:obs.data.error,digest:obs.data.resultSha256}));
  if(cmd==='recover'&&obs.http===200&&obs.data.result){
   assert(obs.data.id===orig.id&&obs.data.resultSha256===orig.resultSha256&&hash(JSON.stringify(obs.data.result))===orig.resultSha256);
   if(!maybe('recovery.json'))save('recovery.json',obs);
  }return;
 }
 const q=load('quote.json');
 if(cmd==='export'){
  const response=maybe('response.json'),body=maybe('delivery.json'),recovery=load('recovery.json'),a=load('attempt.json');
  const original=body??recovery.data;verifyContent(j,q,original);verifyContent(j,q,recovery.data);
  if(!response?.gatewayRaw || !body || original.originAuthorization!=='verified'){
   save('qualification-incomplete-'+randomUUID()+'.json',{offer:j.offer,id:q.id,payer:j.payer,scopeSha256:q.scopeSha256,resultSha256:q.resultSha256,authorizationNonce:q.authorizationNonce,originalDeliveryConfirmed:!!body,delivery:'DELIVERY_RECOVERED',gatewayReceipt:response?.gatewayRaw?'observed':'unobserved',originAuthorization:original.originAuthorization,settlementVerification:maybe('settlement-verification.json'),recoveredResult:recovery.data.result});
   console.error('Incomplete qualification saved. Verify the original nonce read-only. No additional payment.');process.exitCode=2;return;
  }
  verifyDeliveryRevision(j,q,original);verifyDeliveryRevision(j,q,recovery.data);
  assert.equal(original.releaseRevision,recovery.data.releaseRevision);
  const {deliveryToken,readToken,...safe}=original;
  const {readToken:recoveryToken,...safeRecovery}=recovery.data;
  const deferred=q.deliveryMode==='finalized_nonce_v1';
  if(deferred)assert(safe.settlementReceipt?.transaction===decodePaymentResponseHeader(response.gatewayRaw).transaction);
  const record={format:'bni-offer-qualification-1',offer:j.offer,payer:j.payer,machineRevision:original.releaseRevision,attemptRevision:a.revision,quote:q,origin:safe,recovery:safeRecovery,deliveryMode:q.deliveryMode,settlement:decodePaymentResponseHeader(response.gatewayRaw),originalBody:maybe('response-integrity.json'),originalDeliveryConfirmed:!!body&&!deferred,fulfillmentDeliveryConfirmed:!!body,delivery:body?'BUYER_DELIVERY_CONFIRMED':'DELIVERY_RECOVERED'};
  const candidate='qualification-input-'+randomUUID()+'.json';save(candidate,record);
  const proof=JSON.parse(execFileSync(python,[path.join(root,'verify-settlement.py'),file(candidate),'--base-rpc',process.env.BNI_BASE_RPC||'https://mainnet.base.org','--expected-receiver',receiver]));
  if(!maybe('settlement-verification.json'))save('settlement-verification.json',proof);
  if(!maybe('qualification.json'))save('qualification.json',{...record,financial:'SETTLEMENT_VERIFIED',proof});
  if(deferred)await observe(j,q,'DELIVERY_RECOVERED',{publishQualification:true,readToken:recoveryToken,gatewayTransaction:proof.transaction});
  console.log('Qualified settlement and both verified product reads saved.');
  return;
 }
 assert(cmd==='review'||cmd==='submit','Unknown command');
 const latest=await free('preflight',j.input,j.bearer);
 assert(latest.http===200);quoteOK(j,latest.data);assert.deepEqual(latest.data,q,'Quote changed');
 const c=await challenge(j,q);await review(j,q,c.decoded);
 const revision=await version();
 assert(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(revision));
 const terms={offer:j.offer,operation:q.terms.operation,policy:q.policy,job:q.id,payer:j.payer,receiver,chainId:8453,asset:c.decoded.accepts[0].asset,atomic:offers[j.offer].atomic,scopeSha256:q.scopeSha256,resultSha256:q.resultSha256,nonce:q.authorizationNonce,expiresAt:q.expiresAt,revision,challengeSha256:hash(JSON.stringify(c.decoded)),maxExtraBuyerFeeAtomic:'0'};
 if(cmd==='review'){
  if(!maybe('challenge.json'))save('challenge.json',c);
  const template={...terms,approved:false,approvedBy:'',approvedAtUtc:''};
  if(maybe('approval-template.json'))assert.deepEqual(load('approval-template.json'),template);
  else save('approval-template.json',template);
  console.log(JSON.stringify(terms,null,2));return;
 }
 const approval=load('approval.json');
 for(const [k,v] of Object.entries(terms))assert.deepEqual(approval[k],v,'Approval changed: '+k);
 assert(approval.approved===true&&approval.approvedBy?.trim()&&Number.isFinite(Date.parse(approval.approvedAtUtc))&&Date.parse(approval.approvedAtUtc)<=Date.now()&&Date.parse(approval.approvedAtUtc)<q.expiresAt,'Missing transaction-specific approval');
 assert(!maybe('attempt.json'),'Original attempt exists; use free status and recovery');
 assert(x,'Supply the buyer key-file path or --signer with an absolute path to a wallet adapter');
 let acct;
 if(x==='--signer'){
  assert(y && path.isAbsolute(y),'Supply an absolute wallet adapter path');
  acct={address:j.payer,async signTypedData(typed){
   const input=JSON.stringify(typed,(_,v)=>typeof v==='bigint'?v.toString():v);
   save('wallet-request.json',JSON.parse(input));
   const signature=execFileSync(y,[],{input,encoding:'utf8',stdio:['pipe','pipe','inherit'],maxBuffer:65536}).trim();
   const hexSignature=/^0x(?:[0-9a-f]{2})+$/i.test(signature);
   save("wallet-return-metadata.json",{at:utc(),hex:hexSignature,bytes:hexSignature?(signature.length-2)/2:null});
   assert(await verifyWalletAuthorization(typed,signature,j.payer),'Wallet authorization failed EOA or deployed ERC-1271 verification');
   return signature;
  }};
 }else{privatePath(x);acct=privateKeyToAccount(readFileSync(x,'utf8').trim());assert.equal(acct.address.toLowerCase(),j.payer);}
 const startBlock=await balance(j);quoteOK(j,q);
 save('attempt.json',{...terms,startBlock,at:utc()}); // exclusive and durable before signing or sending
 const signed=await createQuotePayload(c.decoded,q,j.offer,acct);
 const evidence={from:signed.payload.authorization.from,to:signed.payload.authorization.to,value:signed.payload.authorization.value,validAfter:signed.payload.authorization.validAfter,validBefore:signed.payload.authorization.validBefore,nonce:signed.payload.authorization.nonce};
 save('authorization-fields.json',evidence);
 const payment=encodePaymentSignatureHeader(signed);
 if(q.deliveryMode==='finalized_nonce_v1'){
  save("private-signed-payload.json",{id:q.id,payment,validBefore:Number(evidence.validBefore)});
  await dispatchSigned(j,q);return;
 }
 await deliveryAttempt({
  paid:()=>request(j.offer,{id:q.id},j.bearer,q.policy,encodePaymentSignatureHeader(signed)),
  read:res=>capture(res,dir,save),
  validate:async body=>{verifyContent(j,q,body);assert(body.releaseRevision===revision);assert(body.deliveryToken&&body.deliveryToken===load('response.json').deliveryToken)},
  persist:async body=>{save('delivery.json',body);await observe(j,q,'BUYER_DELIVERY_CONFIRMED');console.log('Original product bytes saved and verified.');},
  exception:async()=>{try{await observe(j,q,'DELIVERY_EXCEPTION')}catch{}},
  recover:()=>recover(j,q)
 });
 if(maybe('delivery.json')&&!maybe('recovery.json'))await recover(j,q);
}
main().catch(e=>{console.error(e.name==='AssertionError'?String(e.message).split('\n')[0]:'Stopped. Inspect the private job directory and use free status or recovery for any recorded attempt.');process.exitCode=1});
