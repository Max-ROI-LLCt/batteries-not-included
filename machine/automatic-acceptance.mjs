// No value or remote services. Test-only static qualification fixtures pass the normal
// general release gates. The Worker receives real locally signed gateway and buyer data.
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash,randomBytes} from "node:crypto";
import {build} from "esbuild";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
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
const logs=[],receipts={},blockHash="0x"+sha("local-block");let height=10,reads=0;
const options=open=>convertV4MiniflareOptions({name:"bni-machine-readiness",resourcePersistencePath:dir,modules:true,script:compiled.outputFiles[0].text,compatibilityDate:"2026-12-01",durableObjectsPersist:dir,durableObjects:{ORDERS:{className:"ReadinessOrders",useSQLite:true}},
 bindings:{RELEASE:{id:fixed},COMMERCIAL_ENABLED:open?"1":"0",SETTLEMENT_MODE:"finalized-base-v1",ENABLED_PAID_OFFERS:open?Object.keys(index).join(","):"",GATEWAY_BOUND_OFFERS:Object.keys(index).join(",")},
 outboundService:async req=>{
 if(req.url==="https://payments.cloudflare.com/certs")return Response.json({keys:[key]});
 assert(["https://mainnet.base.org","https://base-rpc.publicnode.com"].includes(new URL(req.url).origin));const {id,method,params}=await req.json();reads++;
 let result;const block={number:"0x"+height.toString(16),hash:blockHash,transactions:Object.keys(receipts),timestamp:"0x"+Math.floor(Date.now()/1000).toString(16)};
 if(method==="eth_chainId")result="0x2105";
 else if(method==="eth_getBlockByNumber")result=params[0]==="finalized"?block:{...block,number:params[0]};
 else if(method==="eth_getLogs"){const f=params[0];assert.equal(f.address,asset.toLowerCase());result=logs.filter(l=>JSON.stringify(l.topics)===JSON.stringify(f.topics)&&Number(l.blockNumber)>=Number(f.fromBlock)&&Number(l.blockNumber)<=Number(f.toBlock));}
 else if(method==="eth_getTransactionReceipt")result=receipts[params[0]];
 else throw Error("Unexpected RPC method "+method);
 return Response.json({jsonrpc:"2.0",id,result});
 }});
let mf=new Miniflare(options(true));
async function post(action,j,input,headers={}){
 const res=await mf.dispatchFetch(base+action,{method:"POST",headers:{authorization:"Bearer "+j.bearer,"content-type":"application/json",...headers},body:JSON.stringify(input)});
 assert.equal(res.headers.get("payment-settlement"),null);return {code:res.status,body:await res.json()};
}
async function stage(offer){
 const account=privateKeyToAccount(generatePrivateKey()),j={offer,account,bearer:randomBytes(32).toString("hex")};
 const res=await post("preflight",j,{offer,...fixtures[offer],payer:account.address.toLowerCase()});assert.equal(res.body.purchasable,true,JSON.stringify(res));j.q=res.body;return j;
}
async function headers(j,nonce=j.q.authorizationNonce,validBefore=Math.floor(j.q.expiresAt/1000)){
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
try{
 const jobs=await Promise.all(Object.keys(fixtures).map(stage)),j=jobs[0],wrong=await stage("fit");
 const h=await headers(j);
 assert.equal((await post(j.offer,j,{id:j.q.id})).code,428);
 assert.equal((await post(j.offer,j,{id:j.q.id},await headers(j,"0x"+dummy))).code,403);
 assert.equal((await post(j.offer,j,{id:j.q.id},await headers(j,j.q.authorizationNonce,Math.floor(Date.now()/1000)-5))).code,403);
 assert.equal((await post(j.offer,j,{id:j.q.id,product:"altered"},h)).code,403);
 assert.equal((await post("result",wrong,{id:j.q.id})).code,404);
 const active=jobs.slice(0,-1);
 const synchronous=await Promise.all(Object.keys(fixtures).filter(k=>k!=="catalog").map(stage));
 await Promise.all([...active,wrong].map(async p=>{const h=await headers(p);const r=await post(p.offer,p,{id:p.q.id},h);assert.equal(r.code,202,JSON.stringify(r));assert.equal(r.body.financial,"SETTLEMENT_PENDING");assert(!r.body.result);assert.notEqual((await post(p.offer,p,{id:p.q.id},h)).code,200)}));
 // Dispose the actual runtime. The new instance has only its durable SQLite and saved alarms.
 await mf.dispose();mf=new Miniflare(options(true));height++;
 for(const p of [...jobs,...synchronous])events(p);events(wrong,{nonce:"0x"+sha("unrelated")});
 const recovered=await Promise.all(active.map(async p=>{const s=await wait(p,b=>b.financial==="SETTLEMENT_VERIFIED");assert.equal(s.delivery,null);
  const r=await post("result",p,{id:p.q.id});assert.equal(r.code,200);assert.equal(sha(JSON.stringify(r.body.result)),p.q.resultSha256);return r.body;}));
 const envelopes={};
 for(const p of synchronous){
  await wait(p,b=>b.financial==="SETTLEMENT_VERIFIED");
  const paid=await post(p.offer,p,{id:p.q.id},await headers(p));assert.equal(paid.code,200);
  assert.equal(sha(JSON.stringify(paid.body.result)),p.q.resultSha256);
  envelopes[p.offer]={quote:p.q,payer:p.account.address.toLowerCase(),response:paid.body};
 }
 const last=jobs.at(-1);
 await wait(last,b=>b.financial==="SETTLEMENT_VERIFIED");
 const sync=await post(last.offer,last,{id:last.q.id},await headers(last));assert.equal(sync.code,200);assert.equal(sync.body.result.records.length,25);
 assert.equal(sync.body.resultSha256,sha(JSON.stringify(sync.body.result)));assert(sync.body.deliveryToken);
 assert.equal((await post("status",wrong,{id:wrong.q.id})).body.financial,"SETTLEMENT_PENDING");
 await mf.dispose();mf=new Miniflare(options(false));
 for(const p of jobs){
  const r=await post("result",p,{id:p.q.id});assert.equal(r.code,200);assert.equal(sha(JSON.stringify(r.body.result)),p.q.resultSha256);
  for(let i=0;i<2;i++)assert.equal((await post("delivery-observation",p,{id:p.q.id,resultSha256:p.q.resultSha256,observation:"DELIVERY_RECOVERED"})).body.delivery,"DELIVERY_RECOVERED");
 }
 envelopes.catalog={quote:last.q,payer:last.account.address.toLowerCase(),response:sync.body};
 if(process.argv[2])writeFileSync(process.argv[2],JSON.stringify(envelopes,null,2));
 console.log("PASS six independent nonce-bound buyers, signed HTTP origin validation, simultaneous orders, automatic finality, persistent alarms across two runtime restarts, no token, closed checkout recovery, delayed and synchronous complete results, unrelated transfer rejected, idempotent observations; "+reads+" read-only fixture calls");
}finally{await mf.dispose();rmSync(dir,{recursive:true,force:true})}
