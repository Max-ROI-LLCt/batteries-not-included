// No value or remote services. Test-only static qualification fixtures pass the normal
// general release gates. The Worker receives real locally signed gateway and buyer data.
import {DatabaseSync} from "node:sqlite";
import {readdirSync} from "node:fs";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash,randomBytes} from "node:crypto";
import {build} from "esbuild";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {encodeFunctionData,hashTypedData,keccak256} from "viem";
import {generatePrivateKey,privateKeyToAccount} from "viem/accounts";
const offers=JSON.parse(readFileSync("machine/offers.json"));
const asset="0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",payTo="0x22cf7241E3e24ed0d22d710C86a497084da625cd",network="eip155:8453",base="https://batteries.kinganlogic.com/readiness/api/v1/";
const fixed="00000000-0000-4000-8000-000000000001",sha=x=>createHash("sha256").update(x).digest("hex"),dummy="a".repeat(64);
const fixtures={plan:{products:["80-548900","LER2938"],inventory:{AA:1,AAA:2},tools:[]},fit:{product:"HVY77",accessory:"E91"},manual:{product:"CGV42"},cart:{products:["CGV42","73545","E2014"],inventory:{AA:1,D:2},tools:[]},resolve:{claim:"battery_size",editions:["FDF21","HVY77"],acceptUnresolved:true},catalog:{products:JSON.parse(readFileSync("machine/manual-briefs.json")).map(r=>r.model)}};
const index={},manifest=JSON.parse(readFileSync("machine/public/evidence/manifest.json"));
for(const [i,key] of Object.keys(offers).entries()){
 if(key==="plan")continue;
 const tx="0x"+sha("fixture-"+i),file="qualifications/"+key+"-"+tx+".json";
 manifest.files[file]=dummy;index[key]={verifiedAt:new Date(Date.now()-1000).toISOString(),reviewBefore:new Date(Date.now()+86400000).toISOString(),policy:"bni-"+key+"-1",operation:base+key,amount:offers[key].atomic,asset,network,transaction:tx,transferLogIndex:"0x1",resultSha256:dummy,freeRecoverySha256:dummy,finality:"finalized",sourceSha256:dummy,releaseRevision:fixed,proofUrl:"https://batteries.kinganlogic.com/evidence/"+file,proofSha256:dummy};
}
const compiled=await build({entryPoints:["machine/worker.ts"],format:"esm",bundle:true,write:false,platform:"browser",external:["cloudflare:workers"],plugins:[{name:"offline-certificates",setup(b){
 b.onLoad({filter:/qualification-index\.json$/},()=>({contents:JSON.stringify(index),loader:"json"}));
 b.onLoad({filter:/public\/evidence\/manifest\.json$/},()=>({contents:JSON.stringify(manifest),loader:"json"}));
}}]});
const dir=mkdtempSync(join(tmpdir(),"bni-durable-"));
const keys=await generateKeyPair("EdDSA",{extractable:true}),key={...await exportJWK(keys.publicKey),kid:"fixture",alg:"EdDSA"};
const used="0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5",transfer="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const topic=a=>"0x"+a.slice(2).toLowerCase().padStart(64,"0"),word=n=>"0x"+BigInt(n).toString(16).padStart(64,"0");
const logs=[],receipts={},blockHash="0x"+sha("local-block");let height=10,reads=0,failedOnce=false;
const finalized=process.argv.includes("--finalized");
const group=Object.keys(fixtures).filter(k=>k!=="plan").map(offer=>({offer,account:privateKeyToAccount(generatePrivateKey()),bearer:randomBytes(32).toString("hex")}));
const rejected=[0,1].map(()=>({offer:"fit",account:privateKeyToAccount(generatePrivateKey()),bearer:randomBytes(32).toString("hex")}));
const admissions=[...group,...rejected].map(j=>({payer:j.account.address.toLowerCase(),owners:{[j.offer]:sha(j.bearer)}}));
let anchorFailover=0,backupScans=0,clockShift=0;
const contractWallets=new Map();
const consumed=new Set();let lag=false,unreadable=false,walletReadsDown=false;
const options=open=>convertV4MiniflareOptions({name:"bni-machine-readiness",resourcePersistencePath:dir,modules:true,script:(clockShift?"{const now=Date.now.bind(Date);Date.now=()=>now()+"+clockShift+";}\n":"")+compiled.outputFiles[0].text,compatibilityDate:"2026-12-01",durableObjectsPersist:dir,durableObjects:{ORDERS:{className:"ReadinessOrders",useSQLite:true}},
 bindings:{...(finalized?{FINALIZED_OFFERS:group.map(j=>j.offer).join(","),CONTROLLED_BUYERS:JSON.stringify(admissions)}:{}),RELEASE:{id:fixed},COMMERCIAL_ENABLED:open?"1":"0",SETTLEMENT_MODE:"finalized-base-v1",ENABLED_PAID_OFFERS:open&&!finalized?Object.keys(index).join(","):"",GATEWAY_BOUND_OFFERS:Object.keys(offers).join(",")},
 outboundService:async req=>{
 if(req.url==="https://payments.cloudflare.com/certs")return Response.json({keys:[key]});
 assert(["https://mainnet.base.org","https://base-rpc.publicnode.com","https://base.gateway.tenderly.co","https://base.drpc.org"].includes(new URL(req.url).origin));const request=await req.json();reads++;
 const evmBlock={number:"0x"+height.toString(16),hash:blockHash,timestamp:"0x"+Math.floor((Date.now()+clockShift)/1000).toString(16),difficulty:"0x0",mixHash:blockHash,miner:payTo,gasLimit:"0x989680",baseFeePerGas:"0x1",transactions:Object.keys(receipts)};
 if(Array.isArray(request)){
  if(walletReadsDown)return new Response("unavailable",{status:503});
  const result=request.map(({method,id,params})=>({jsonrpc:"2.0",id,result:method==="eth_getCode"?(contractWallets.get(params[0].toLowerCase())??"0x"):method==="eth_chainId"?"0x2105":method==="eth_getBlockByNumber"?evmBlock:method==="eth_getTransactionCount"||method==="eth_getBalance"?"0x0":null}));
  return Response.json(result);
 }
 const {id,method,params}=request;
 if(finalized && !anchorFailover && method==="eth_chainId" && req.url.startsWith("https://base-rpc.publicnode.com")){anchorFailover++;return new Response("rate limit",{status:429});}
 let result;const block={...evmBlock,number:"0x"+height.toString(16),hash:blockHash,transactions:Object.keys(receipts),timestamp:"0x"+Math.floor((Date.now()+clockShift-(lag?60000:0))/1000).toString(16)};
 if(method==="eth_getCode")result=contractWallets.get(params[0].toLowerCase())??"0x";
 else if(method==="eth_getStorageAt")result=word(0);
 else if(method==="eth_call"){
  assert.equal(params[0].to,asset.toLowerCase());assert.match(params[0].data,/^0xe94a0102[0-9a-f]{128}$/);assert.equal(params[1],block.number);
  if(unreadable)return new Response("",{status:503});
  result=word(consumed.has("0x"+params[0].data.slice(-64))?1:0);
 }else if(method==="eth_chainId")result="0x2105";
 else if(method==="eth_getBlockByNumber")result=params[0]==="finalized"?block:{...block,number:params[0]};
 else if(method==="eth_getLogs"){
  if(finalized && (new URL(req.url).host==="mainnet.base.org" || new URL(req.url).host==="base-rpc.publicnode.com"))return new Response("fixture throttling",{status:429});
  if(finalized)backupScans++;
  const f=params[0];assert.equal(f.address,asset.toLowerCase());result=logs.filter(l=>JSON.stringify(l.topics)===JSON.stringify(f.topics)&&Number(l.blockNumber)>=Number(f.fromBlock)&&Number(l.blockNumber)<=Number(f.toBlock));}
 else if(method==="eth_getTransactionReceipt"){
  if(!failedOnce){failedOnce=true;return new Response("temporary upstream problem",{status:503});}
  result=receipts[params[0]];
 }
 else throw Error("Unexpected RPC method "+method);
 return Response.json({jsonrpc:"2.0",id,result});
 }});
let mf=new Miniflare(options(true));
async function post(action,j,input,headers={}){
 const res=await mf.dispatchFetch(base+action,{method:"POST",headers:{authorization:"Bearer "+j.bearer,"content-type":"application/json",...headers},body:JSON.stringify(input)});
 assert.equal(res.headers.get("payment-settlement"),null);assert.equal(res.headers.get("payment-response"),null);const bytes=Buffer.from(await res.arrayBuffer());return {code:res.status,body:JSON.parse(bytes),bytes,headers:res.headers};
}
async function stage(offer){
 const account=privateKeyToAccount(generatePrivateKey()),j={offer,account,bearer:randomBytes(32).toString("hex")};
 const res=await post("preflight",j,{offer,...fixtures[offer],payer:account.address.toLowerCase()});assert.equal(res.body.purchasable,true,JSON.stringify(res));j.q=res.body;return j;
}
async function headers(j,nonce=j.q.authorizationNonce,validBefore=Math.min(Math.floor(j.q.expiresAt/1000),Math.floor(Date.now()/1000)+3600)){
 const {offer,account}=j,a={from:account.address,to:payTo,value:offers[offer].atomic,validAfter:"0",validBefore:String(validBefore),nonce};
 const fields=[["from","address"],["to","address"],["value","uint256"],["validAfter","uint256"],["validBefore","uint256"],["nonce","bytes32"]].map(([name,type])=>({name,type}));
 const signature=await account.signTypedData({domain:{name:"USD Coin",version:"2",chainId:8453,verifyingContract:asset},primaryType:"TransferWithAuthorization",types:{TransferWithAuthorization:fields},message:a});
 const payload={x402Version:2,accepted:{scheme:"exact",network,amount:a.value,asset,payTo},resource:{url:base+offer},payload:{authorization:a,signature}};
 const jwt=await new SignJWT({scheme:"exact",amount:a.value}).setProtectedHeader({alg:"EdDSA",kid:"fixture"}).setAudience(base+offer).setIssuedAt().setNotBefore("0s").setJti(j.q.id).setExpirationTime("2m").sign(keys.privateKey);
 return {"bni-policy":j.q.policy,"payment-context":jwt,"payment-signature":Buffer.from(JSON.stringify(payload)).toString("base64")};
}
function events(j,{nonce=j.q.authorizationNonce,multiple=false}={}){
 const tx="0x"+sha(nonce),common={address:asset.toLowerCase(),transactionHash:tx,blockHash,blockNumber:"0x"+height.toString(16),removed:false};
 const auth={...common,logIndex:"0x0",data:"0x",topics:[used,topic(j.account.address),nonce]},debit={...common,logIndex:"0x1",topics:[transfer,topic(j.account.address),topic(payTo)],data:word(offers[j.offer].atomic)};
 logs.push(auth);receipts[tx]={...common,status:"0x1",logs:[auth,debit,...(multiple?[{...debit,logIndex:"0x2"}]:[])]};
}
async function wait(j,condition,limit=85000){
 const until=Date.now()+limit;
 do{const {body:s}=await post("status",j,{id:j.q.id});if(condition(s))return s;await new Promise(r=>setTimeout(r,500))}while(Date.now()<until);
 throw Error("Alarm did not reach expected state: "+j.offer+" "+JSON.stringify((await post("status",j,{id:j.q.id})).body));
}
async function synchronous(){
 const jobs=await Promise.all(Object.keys(fixtures).map(stage)),j=jobs[0],wrong=await stage("fit");
 const h=await headers(j);
 assert.equal((await post(j.offer,j,{id:j.q.id})).code,428);
 assert.equal((await post(j.offer,j,{id:j.q.id},await headers(j,"0x"+dummy))).code,403);
 assert.equal((await post(j.offer,j,{id:j.q.id},await headers(j,j.q.authorizationNonce,Math.floor(Date.now()/1000)-5))).code,403);
 assert.equal((await post(j.offer,j,{id:j.q.id,product:"altered"},h)).code,403);
 assert.equal((await post("result",wrong,{id:j.q.id})).code,404);
 const fit=jobs.find(p=>p.offer==="fit");
 assert.equal((await post("fit",fit,{id:fit.q.id},await headers(wrong))).code,403);
 const orphan=await stage("manual"),broken=await stage("manual"),envelopes={};
 const paid=await Promise.all([...jobs,wrong].map(async p=>{
  const signed=await headers(p),r=await post(p.offer,p,{id:p.q.id},signed);
  assert.equal(r.code,200,JSON.stringify(r.body));assert.match(r.headers.get("content-type"),/^application\/json/);
  assert.equal(r.body.financial,"SETTLEMENT_PENDING");assert.equal(r.body.deliveryAttempt,"DELIVERY_ATTEMPTED");
  assert.equal(r.body.gatewaySettlementEvidence,"ORIGIN_HAS_NO_SETTLEMENT_RECEIPT");
  assert.equal(sha(JSON.stringify(r.body.result)),p.q.resultSha256);assert.equal(r.headers.get("bni-delivery-token"),r.body.deliveryToken);
  assert.notEqual((await post(p.offer,p,{id:p.q.id},signed)).code,200);
  assert.equal((await post("result",p,{id:p.q.id})).code,202);
  const free=await post("result",p,{id:p.q.id,deliveryToken:r.body.deliveryToken});
  assert.equal(free.code,200);assert.deepEqual(free.body.result,r.body.result);
  return r;
 }));
 const cat=paid[jobs.length-1],product=cat.body.result;
 assert(cat.bytes.length>65536);assert.equal(product.records.length,25);assert.equal(product.reviewQueue.length,25);
 assert.equal(product.csv.length,28683);assert.equal(new Set(product.records.map(r=>r.model)).size,25);
 for(const rec of product.records){
  assert((rec.power.length || rec.supplies?.length) && rec.setup.length && rec.evidence && rec.source.startsWith("https://") && /^[0-9a-f]{64}$/.test(rec.sha256));
  assert(product.reviewQueue.some(q=>q.model===rec.model));assert(product.csv.includes(rec.model));
 }
 for(const field of ["modelCalls","searchCalls","hostedSessions"])assert.equal(product.meters[field],0);
 // Simulate a storage fault only in the private fixture DB while the runtime is offline.
 await mf.dispose();
 const file=readdirSync(dir,{recursive:true}).find(n=>{
  if(!n.endsWith(".sqlite"))return false;const db=new DatabaseSync(join(dir,n));
  try{return !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='payment_watch'").get();}finally{db.close();}
 });
 assert(file);const db=new DatabaseSync(join(dir,file));
 db.prepare("UPDATE frozen_purchases SET quote='{}' WHERE job=?").run(broken.q.id);
 db.prepare("UPDATE orders SET receipt='{}' WHERE id=?").run(broken.q.id);
 db.prepare("DELETE FROM orders WHERE id=?").run(orphan.q.id);db.close();
 height++;for(const p of [...jobs,orphan,broken])events(p);events(wrong,{nonce:"0x"+sha("unrelated")});
 mf=new Miniflare(options(false));
 for(const [i,p] of jobs.entries()){
  const status=await wait(p,s=>s.financial==="SETTLEMENT_VERIFIED");assert.equal(status.delivery,null);
  const free=await post("result",p,{id:p.q.id});assert.equal(free.code,200);assert.deepEqual(free.body.result,paid[i].body.result);
  assert.equal(free.body.settlement,paid[i].body.settlement);assert.equal(free.body.settlementReceipt.finality,"finalized");
  for(let n=0;n<2;n++)assert.equal((await post("delivery-observation",p,{id:p.q.id,resultSha256:p.q.resultSha256,observation:"DELIVERY_RECOVERED"})).body.delivery,"DELIVERY_RECOVERED");
  envelopes[p.offer]={quote:p.q,payer:p.account.address.toLowerCase(),response:paid[i].body};
 }
 await wait(orphan,s=>s.financial==="SETTLEMENT_VERIFIED" && s.status==="delivered_at_origin");
 const recovered=await post("result",orphan,{id:orphan.q.id});assert.equal(recovered.code,200);assert.equal(recovered.body.execution,null);
 assert.equal(recovered.body.originAuthorization,"not_observed");assert.equal(recovered.body.fulfillmentSource,"finalized_nonce_recovery");
 assert.equal(sha(JSON.stringify(recovered.body.result)),orphan.q.resultSha256);
 await wait(broken,s=>s.financial==="SETTLEMENT_VERIFIED" && s.delivery==="DELIVERY_EXCEPTION");
 await mf.dispose();mf=new Miniflare(options(false));
 const exception=await post("result",broken,{id:broken.q.id});assert.equal(exception.code,409);
 assert(exception.body.requiresReview && exception.body.settlementReceipt);assert.equal((await post("result",wrong,{id:broken.q.id})).code,404);
 assert.equal((await post("status",wrong,{id:wrong.q.id})).body.financial,"SETTLEMENT_PENDING");assert(failedOnce);
 await mf.dispose();
 const counts=new DatabaseSync(join(dir,file));
 try{
  assert.equal(counts.prepare("SELECT count(*) n FROM recognized_sales").get().n,jobs.length+1);
  assert.equal(counts.prepare("SELECT sum(fulfilled) n FROM settlement_counts").get().n,jobs.length+1);
  assert.equal(counts.prepare("SELECT count(*) n FROM delivery_exceptions WHERE reason='verified_payment_fulfillment_unavailable'").get().n,1);
  assert.equal(counts.prepare("SELECT count(*) n FROM public_settlements").get().n,0);
 }finally{counts.close();}
 if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(envelopes,null,2));
 console.log("PASS six independent synchronous complete HTTP 200s before settlement; Catalog "+cat.bytes.length+" UTF-8 bytes, 25 records, 25 reviews, "+product.csv.length+" CSV characters; concurrent independent buyers, read-only retry, closed checkout restart recovery, finalized payment without origin, durable paid exception, unrelated event, replay rejection. "+reads+" read-only RPC fixture calls.");
}
async function finalizedAcceptance(){
 const examples={};
 const other={account:privateKeyToAccount(generatePrivateKey()),bearer:randomBytes(32).toString("hex")};
 for(const j of group){
  const input={offer:j.offer,...fixtures[j.offer],payer:j.account.address.toLowerCase()};
  const stranger=await post("preflight",other,input);assert.equal(stranger.body.purchasable,false);
  const wrongPayer=await post("preflight",j,{...input,payer:other.account.address});assert.equal(wrongPayer.body.purchasable,false);
  j.q=(await post("preflight",j,input)).body;assert(j.q.purchasable && j.q.id && j.q.deliveryMode==="finalized_nonce_v1");
  const h=await headers(j);let signed=h["payment-signature"];delete h["payment-signature"];
  if(j.offer==="fit"){
   const payload=JSON.parse(Buffer.from(signed,"base64"));
   const a=payload.payload.authorization,signature="0x"+"ab".repeat(224);
   const fields=[["from","address"],["to","address"],["value","uint256"],["validAfter","uint256"],["validBefore","uint256"],["nonce","bytes32"]].map(([name,type])=>({name,type}));
   const digest=hashTypedData({primaryType:"TransferWithAuthorization",types:{TransferWithAuthorization:fields},domain:{name:"USD Coin",version:"2",chainId:8453,verifyingContract:asset},message:a});
   const data=encodeFunctionData({abi:[{type:"function",name:"isValidSignature",inputs:[{type:"bytes32"},{type:"bytes"}],outputs:[{type:"bytes4"}]}],args:[digest,signature]});
   // Return the ERC-1271 magic word only for precisely this digest and signature.
   contractWallets.set(j.account.address.toLowerCase(),"0x365f5f37365f207f"+keccak256(data).slice(2)+"14602f575f5ff35b631626ba7e60e01b5f5260205ff3");

   payload.payload.signature=signature;signed=Buffer.from(JSON.stringify(payload)).toString("base64");
  }
  assert.equal((await post(j.offer,j,{id:j.q.id,orderAuthorization:signed},{"bni-policy":j.q.policy})).code,402);

  const notice={id:j.q.id,nonce:j.q.authorizationNonce,payloadSha256:sha(signed),validBefore:Number(JSON.parse(Buffer.from(signed,"base64")).payload.authorization.validBefore)};
  assert.equal((await post("submission-intent",other,notice)).code,404);
  const noticeResult=await post("submission-intent",j,notice);assert.equal(noticeResult.code,200,JSON.stringify(noticeResult.body));
  assert.deepEqual((await post("submission-intent",j,notice)).body,noticeResult.body);
  assert.equal((await post("submission-intent",j,{...notice,payloadSha256:"b".repeat(64)})).code,409);
  assert.equal((await post("preflight",j,input)).body.purchasable,false);
  const result=await post(j.offer,j,{id:j.q.id,orderAuthorization:signed},h);
  assert.equal(result.code,202,JSON.stringify(result.body));examples[j.offer]={accepted:result.body};assert(!result.body.result && !result.body.deliveryToken);
  assert.equal((await post("result",j,{id:j.q.id})).code,202);
  assert.notEqual((await post(j.offer,j,{id:j.q.id,orderAuthorization:signed},h)).code,202);
  assert.equal((await post("preflight",j,input)).body.purchasable,false);
 }
 for(const [i,j] of rejected.entries()){
  const input={offer:j.offer,...fixtures.fit,payer:j.account.address.toLowerCase()};
  j.q=(await post("preflight",j,input)).body;const h=await headers(j);
  const claim=JSON.parse(Buffer.from(h["payment-signature"],"base64"));delete h["payment-signature"];
  claim.payload.signature="0x"+"ac".repeat(224);
  walletReadsDown=i===1;
  const refusal=await post(j.offer,j,{id:j.q.id,orderAuthorization:Buffer.from(JSON.stringify(claim)).toString("base64")},h);
  walletReadsDown=false;
  assert.equal(refusal.code,i===0?403:503,JSON.stringify(refusal.body));
  const status=(await post("status",j,{id:j.q.id})).body;
  assert.equal(status.submissionHold,i===0?"order_authorization_rejected":"wallet_state_read_unavailable");
  assert(!status.purchasable && !status.execution && status.financial==="SETTLEMENT_PENDING");
  assert.equal((await post("preflight",j,input)).body.purchasable,false);
  assert.equal((await post("result",j,{id:j.q.id})).code,202);
 }
 await mf.dispose();mf=new Miniflare(options(true));height++;
 for(const j of group)events(j);
 events(rejected[0]);
 for(const j of group){
  await wait(j,s=>s.financial==="SETTLEMENT_VERIFIED" && s.status==="delivered_at_origin",125000);
  const first=await post("result",j,{id:j.q.id});
  assert.equal(first.code,200);assert.equal(sha(JSON.stringify(first.body.result)),j.q.resultSha256);
  const {readToken,...product}=first.body;examples[j.offer].delivered={...product,readToken:"<private one-use buyer read token>"};
  assert.equal(first.body.originAuthorization,"verified");assert.equal(first.body.readPurpose,"delivery");
  assert.equal((await post("result",other,{id:j.q.id})).code,404);
  if(j.offer==="catalog"){assert(first.bytes.length>65536);assert.equal(first.body.result.records.length,25);assert.equal(first.body.result.csv.length,28683);}
  const claim={id:j.q.id,resultSha256:j.q.resultSha256,observation:"BUYER_DELIVERY_CONFIRMED",readToken:first.body.readToken};
  assert.equal((await post("delivery-observation",j,claim)).code,200);
  const free=await post("result",j,{id:j.q.id});assert.deepEqual(free.body.result,first.body.result);
  assert.equal(free.body.readPurpose,"recovery");assert.notEqual(free.body.readToken,first.body.readToken);
  const last={...claim,observation:"DELIVERY_RECOVERED",publishQualification:true,readToken:free.body.readToken};
  assert.equal((await post("delivery-observation",j,{...last,gatewayTransaction:"0x"+dummy})).code,409);
  assert.equal((await post("delivery-observation",j,{...last,gatewayTransaction:first.body.settlementReceipt.transaction})).code,200);
  const newBuyer=await stage(j.offer);assert(newBuyer.q.purchasable && newBuyer.q.deliveryMode==="finalized_nonce_v1");
 }
 if(process.env.BNI_EXAMPLE_OUTPUT)writeFileSync(process.env.BNI_EXAMPLE_OUTPUT,JSON.stringify(examples));
 await wait(rejected[0],s=>s.financial==="SETTLEMENT_VERIFIED" && s.status==="delivered_at_origin",125000);
 const recoveredOnly=await post("result",rejected[0],{id:rejected[0].q.id});
 assert.equal(recoveredOnly.code,200);assert.equal(recoveredOnly.body.originAuthorization,"not_observed");
 assert.equal(sha(JSON.stringify(recoveredOnly.body.result)),rejected[0].q.resultSha256);
 assert.equal(anchorFailover,1);assert(backupScans>0);
 console.log("PASS five controlled real-HTTP fixture sales with no forwarded signature, original owner and payer, delayed complete authenticated product, 25-record Catalog, retry, restart, unique finality and second free capture. Five independent new buyers obtained general quotes only after acceptance.");
}
async function renewalAcceptance(){
 // Construct expired but internally valid pre-upgrade quotes in an offline fixture database.
 const inputs=group.map(j=>({offer:j.offer,...fixtures[j.offer],payer:j.account.address.toLowerCase()}));
 for(const [i,j] of group.entries()){
  j.q=(await post("preflight",j,inputs[i])).body;
  assert(j.q.purchasable && j.q.expiresAt>Date.now()+7190000);
 }
 await mf.dispose();
 const file=readdirSync(dir,{recursive:true}).find(n=>{
  if(!n.endsWith(".sqlite"))return false;const d=new DatabaseSync(join(dir,n));
  try{return !!d.prepare("SELECT 1 FROM sqlite_master WHERE name='orders'").get();}finally{d.close();}
 });
 const db=new DatabaseSync(join(dir,file)),expires=Date.now()-15000;
 for(const j of group){
  const id=j.q.id,f=JSON.parse(db.prepare("SELECT receipt FROM orders WHERE id=?").get(id).receipt);
  f.nonce="0x"+sha(JSON.stringify(["bni-payment-v1",id,f.scopeSha256,f.resultSha256,f.payer,f.purchaseTerms,expires,payTo]));
  j.oldNonce=f.nonce;
  db.prepare("UPDATE orders SET expires=?,receipt=? WHERE id=?").run(expires,JSON.stringify(f),id);
  db.prepare("UPDATE frozen_purchases SET quote=?,commitment=? WHERE job=?").run(JSON.stringify(f),sha(JSON.stringify([f.payer,f.nonce])),id);
  db.prepare("UPDATE payment_watch SET nonce=?,quote_until=?,due=?,attempts=3 WHERE job=?").run(f.nonce,expires,Date.now()+600000,id);
 }
 const [fit,manual,cart,resolve,catalog]=group;
 db.prepare("UPDATE payment_watch SET origin='{}' WHERE job=?").run(manual.q.id);
 db.prepare("UPDATE payment_watch SET last_error='ambiguous_receipt' WHERE job=?").run(resolve.q.id);
 consumed.add(cart.oldNonce);
 db.prepare("INSERT INTO submission_holds(job,kind,observed,reference) VALUES(?,?,?,?)").run(resolve.q.id,"buyer_reported_single_post",Date.now(),"public-test-report");
 db.prepare("INSERT INTO payment_intents SELECT owner,id FROM orders WHERE id=?").run(resolve.q.id);
 db.prepare("UPDATE payment_watch SET due=? WHERE job=?").run(Date.now(),resolve.q.id);
 db.close();
 mf=new Miniflare(options(true));
 const reload=(i)=>post("preflight",group[i],inputs[i]);
 for(const i of [1,2,3]){
  const held=(await reload(i)).body;assert.equal(held.id,group[i].q.id);assert.equal(held.purchasable,false);
 }
 lag=true;assert.equal((await reload(0)).body.purchasable,false);lag=false;
 unreadable=true;assert.equal((await reload(4)).body.purchasable,false);unreadable=false;
 for(const [i,j] of [[0,fit],[4,catalog]]){
  const [a,b]=await Promise.all([reload(i),reload(i)]);assert.equal(a.body.id,b.body.id);
  assert(a.body.purchasable && a.body.expiresAt>Date.now()+7190000);assert.notEqual(a.body.id,j.q.id);
  assert.notEqual(a.body.authorizationNonce,j.oldNonce);assert.equal(a.body.resultSha256,j.q.resultSha256);
  assert.equal((await post("result",j,{id:a.body.id})).code,202);
  const stale=await post(j.offer,j,{id:j.q.id,orderAuthorization:"invalid"});assert(stale.code>=400);
 }
 const choose=j=>({id:j.q.id,requestId:crypto.randomUUID(),decision:"request_distinct_order_after_verified_nonpayment"});
 assert.equal((await post("new-order",manual,choose(manual))).code,409);
 const closed=await wait(resolve,s=>s.status==="original_attempt_closed_unpaid");
 assert(!closed.purchasable && closed.settlementResolution.hash===blockHash && closed.settlementResolution.time>=expires);
 assert.equal((await post("result",resolve,{id:resolve.q.id})).code,409);
 const again=await reload(3);assert.equal(again.body.id,resolve.q.id);assert.equal(again.body.purchasable,false);
 const intent=choose(resolve);
 assert.equal((await post("new-order",cart,intent)).code,404);
 const [x,y]=await Promise.all([post("new-order",resolve,intent),post("new-order",resolve,intent)]);
 assert.equal(x.code,200,JSON.stringify(x.body));assert.equal(x.body.id,y.body.id);assert(x.body.purchasable);
 assert.notEqual(x.body.id,resolve.q.id);assert.notEqual(x.body.authorizationNonce,resolve.oldNonce);
 assert.equal((await post("new-order",resolve,choose(resolve))).code,409);
 assert.equal((await reload(3)).body.id,x.body.id);
 assert.equal((await post("status",resolve,{id:resolve.q.id})).body.status,"original_attempt_closed_unpaid");
 assert.equal((await post("result",resolve,{id:resolve.q.id})).code,409);
 const newJob={...resolve,q:x.body},hdr=await headers(newJob),signed=hdr["payment-signature"];delete hdr["payment-signature"];
 const dispatch={id:x.body.id,nonce:x.body.authorizationNonce,payloadSha256:sha(signed),validBefore:Number(JSON.parse(Buffer.from(signed,"base64")).payload.authorization.validBefore)};
 assert.equal((await post("submission-intent",newJob,dispatch)).code,200);
 await mf.dispose();mf=new Miniflare(options(true));
 assert.equal((await post("status",newJob,{id:x.body.id})).body.submissionHold,"buyer_dispatch_committed");
 const accepted=await post(newJob.offer,newJob,{id:x.body.id,orderAuthorization:signed},hdr);
 assert.equal(accepted.code,202,JSON.stringify(accepted.body));
 await mf.dispose();mf=new Miniflare(options(true));height++;events(newJob);
 await wait(newJob,s=>s.financial==="SETTLEMENT_VERIFIED" && s.status==="delivered_at_origin",125000);
 assert.equal((await post("result",newJob,{id:x.body.id})).code,200);assert.equal((await post("result",resolve,{id:resolve.q.id})).code,409);
 console.log("PASS explicit distinct purchase only after finalized nonpayment, original job permanently locked, same bearer, two concurrent intents idempotent, new nonce, restart and separate fulfillment, zero seller actions or GitHub access.");
 console.log("PASS submitted job locked through expiry; finalized unused state closes without another payment.");
 console.log("PASS expired original quotes across restart, concurrent idempotent renewal, two-hour window, consumed nonce, origin attempt, ambiguous receipt, delayed finality, failed RPC, unchanged result and unpaid recovery guard.");
}
async function disconnectedBuyer(){
 const j=group[0],input={offer:j.offer,...fixtures[j.offer],payer:j.account.address.toLowerCase()};
 j.q=(await post("preflight",j,input)).body;
 const h=await headers(j),encoded=h["payment-signature"],a=JSON.parse(Buffer.from(encoded,"base64")).payload.authorization;
 const receipt=await post("submission-intent",j,{id:j.q.id,nonce:a.nonce,payloadSha256:sha(encoded),validBefore:Number(a.validBefore)});
 assert.equal(receipt.code,200);assert.equal(receipt.body.paymentSubmittedByThisOperation,false);
 // Simulate a disconnection before the gateway sees anything. Restart only the Worker
 // with a future clock. Its persisted production alarm must resolve the nonce on its own.
 await mf.dispose();clockShift=7205000;mf=new Miniflare(options(true));
 const terminal=await wait(j,s=>s.status==="original_attempt_closed_unpaid");
 assert.equal(terminal.submissionHold,"buyer_dispatch_committed");assert(terminal.settlementResolution.time>=j.q.expiresAt);
 const distinct=await post("new-order",j,{id:j.q.id,requestId:crypto.randomUUID(),decision:"request_distinct_order_after_verified_nonpayment"});
 assert.equal(distinct.code,200);assert(distinct.body.purchasable && distinct.body.id!==j.q.id);
 assert.equal((await post("result",j,{id:j.q.id})).code,409);
 console.log("PASS supported buyer committed via free HTTP and disconnected before the paid POST; persistent production alarm independently proved final nonpayment and a separate order was available on explicit buyer request. No issue, operator, seller script or payment.");
}
try{if(process.argv.includes("--disconnect"))await disconnectedBuyer();else if(process.argv.includes("--renewal"))await renewalAcceptance();else if(finalized)await finalizedAcceptance();else await synchronous();}finally{await mf.dispose();rmSync(dir,{recursive:true,force:true})}
