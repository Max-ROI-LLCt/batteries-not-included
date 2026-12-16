// Local Worker, durable SQLite, real signature algorithms and published document data.
// The synthetic signer has no funds. This program has no RPC client or network transport to Base.
import {createQuotePayload} from "./buyer/quote-scheme.mjs";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {generateKeyPair,exportJWK,SignJWT} from "jose";
import {generatePrivateKey,privateKeyToAccount} from "viem/accounts";
import {randomBytes,createHash} from "node:crypto";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {build} from "esbuild";
const api="https://batteries.kinganlogic.com/readiness/api/v1/";
const docs=JSON.parse(readFileSync(new URL("./manual-briefs.json",import.meta.url)));
const evidence=readFileSync(process.argv[2],"utf8");
const wallet=privateKeyToAccount(generatePrivateKey()),payee="0x22cf7241E3e24ed0d22d710C86a497084da625cd";
const asset="0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",domain={name:"USD Coin",version:"2",chainId:8453,verifyingContract:asset};
const types={TransferWithAuthorization:[["from","address"],["to","address"],["value","uint256"],["validAfter","uint256"],["validBefore","uint256"],["nonce","bytes32"]].map(([name,type])=>({name,type}))};
const kp=await generateKeyPair("EdDSA",{extractable:true}),key={...await exportJWK(kp.publicKey),kid:"local",alg:"EdDSA"};
const temp=mkdtempSync(join(tmpdir(),"bni-offer-tests-"));const scope=()=>randomBytes(32).toString("hex");
const allSkus=docs.map(r=>r.model),digest=x=>createHash("sha256").update(JSON.stringify(x)).digest("hex");
const opts=(offer="",job="",operator="",bound=offer,script=evidence)=>convertV4MiniflareOptions({modules:true,script,compatibilityDate:"2026-12-01",durableObjectsPersist:temp,durableObjects:{ORDERS:{className:"ReadinessOrders",useSQLite:true}},
 bindings:{RELEASE:{id:"00000000-0000-4000-8000-000000000000"},COMMERCIAL_ENABLED:"0",EXTRA_CHECKOUT:"qualification",QUALIFICATION_OFFER:offer,EXTRA_JOB_ID:job,GATEWAY_BOUND_OFFERS:bound,QUALIFICATION_OWNER_SHA256:createHash("sha256").update(operator).digest("hex")},outboundService:async r=>{assert.equal(r.url,"https://payments.cloudflare.com/certs");return Response.json({keys:[key]});}});
const mf=new Miniflare(opts());let n=0;
const ownerDigest=value=>createHash("sha256").update(value).digest("hex");
async function ordersCall(name,owner,body,auth){
 const ns=await mf.getDurableObjectNamespace("ORDERS");
 const response=await ns.getByName("v1").execute(name,ownerDigest(owner),body,auth);
 return {status:response.status,data:await response.json()};
}
// This map lives only in the simulated gateway. HTTP clients cannot populate a trusted binding.
const issued=new Map();
async function call(name,key,body,headers={}){
 const r=await mf.dispatchFetch(api+name,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+key,...headers},body:JSON.stringify(body)});
 assert.equal(r.headers.get("payment-settlement"),null);assert.equal(r.headers.get("payment-response"),null);
 const data=await r.json();
 if(data.error==="gateway_authorization_binding_unavailable"){
   const req=new Request(api+name,{method:"POST",headers});
   const trusted=issued.get(headers["payment-context"]);
   const buyer=await inspectAuthorization(req,name);
   if(!buyer || !trusted || ownerDigest(headers["payment-signature"])!==trusted.payloadDigest)
     return {status:r.status,data};
   // Only private test RPC simulates a provider that authenticated this exact authorization.
   const auth={authorization:ownerDigest(headers["payment-context"]),expires:trusted.expires,buyer,verifiedBuyerCommitment:buyer.commitment};
   return ordersCall(name,key,body,auth);
 }
 return {status:r.status,data};
}
function check(label,value){assert.ok(value,label);n++;console.log("PASS",label)}
// Exercise future published schemas with a test-only offer list, never a production qualification.
const bundle = await build({stdin:{contents:'export {offerContracts} from "./machine/offer-contract"; export {offerTerms,servicePolicy} from "./machine/offers"; export {inspectAuthorization} from "./machine/quote-payment";',resolveDir:process.cwd()},bundle:true,format:"esm",platform:"browser",write:false});
const {offerContracts,offerTerms,servicePolicy,inspectAuthorization} = await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const closedSchema = JSON.parse(readFileSync(new URL("./openapi.json",import.meta.url)));
assert.deepEqual(offerContracts([]),closedSchema);
const validateRows = [];
const samples={fit:{product:"HVY77",accessory:"E91"},manual:{product:"CGV42"},cart:{products:["CGV42","73545","E2014"],inventory:{AA:1,D:2}},resolve:{claim:"battery_size",editions:["FDF21","HVY77"],acceptUnresolved:true},catalog:{products:allSkus}};
const listing = Object.keys(samples).map(id=>({...offerTerms(id),policy:servicePolicy(id),proofUrl:"https://example.invalid/local-only"}));
const testedContract = offerContracts(listing);
assert.deepEqual(offerContracts([]),closedSchema);
function captureSchema(operation,side,body) {
  const post=testedContract.paths["/api/v1/"+operation].post;
  const schema=(side==="request"?post.requestBody:post.responses["200"]).content["application/json"].schema;
  validateRows.push({operation,side,body,schema});
}
const amounts={fit:"50000",manual:"100000",cart:"200000",resolve:"390000",catalog:"2000000"};
async function authorize(name,q,mutate={}){
 const a={from:wallet.address,to:payee,value:amounts[name],validAfter:"0",validBefore:String(Math.min(Math.floor(q.expiresAt/1000),Math.floor(Date.now()/1000)+3600)),nonce:q.authorizationNonce,...mutate};
 const sig=await wallet.signTypedData({domain,types,primaryType:"TransferWithAuthorization",message:a});
 const encoded=Buffer.from(JSON.stringify({x402Version:2,resource:{url:api+name},accepted:{scheme:"exact",amount:amounts[name],network:"eip155:8453",asset,payTo:payee},payload:{authorization:a,signature:sig}})).toString("base64");
 return mockHeaders(name,q.policy,encoded);
}
async function mockHeaders(name,policy,encoded){
 const ctx=await new SignJWT({scheme:"exact",amount:amounts[name]}).setJti(crypto.randomUUID()).setProtectedHeader({alg:"EdDSA",kid:"local"}).setAudience(api+name).setIssuedAt().setNotBefore("0s").setExpirationTime("2m").sign(kp.privateKey);
 issued.set(ctx,{payloadDigest:ownerDigest(encoded),expires:Date.now()+120000});
 return {"bni-policy":policy,"payment-context":ctx,"payment-signature":encoded};
}
try{
 const previous=process.argv[3]?readFileSync(process.argv[3],"utf8"):null;
 let originalQuote,originalOwner=scope();
 const originalInput={products:["LER2938","80-548900"],inventory:{AA:1,AAA:2}};
 if(previous){
   await mf.setOptions(opts("","","","",previous));
   originalQuote=(await call("preflight",originalOwner,originalInput)).data;
   assert.ok(originalQuote.id && originalQuote.resultSha256);
   await mf.setOptions(opts());
   const migrated=(await call("preflight",originalOwner,originalInput)).data;
   check("existing plan quote survives cutover",migrated.id===originalQuote.id && migrated.resultSha256===originalQuote.resultSha256);
 }
 const inactive=(await call("preflight",scope(),{offer:"manual",product:"CGV42",payer:wallet.address}));
 check("unpublished manual cannot reserve a paid quote",inactive.status===200 && inactive.data.purchasable===false && !inactive.data.id);
 for(const [name,sample] of Object.entries(samples)){
  const owner=scope(),body={offer:name,...sample,payer:wallet.address};
  await mf.setOptions(opts(name,"",owner));
  const outsider=await call("preflight",scope(),body);
  check(name+" rejects unrelated qualification reservations",outsider.status===200 && outsider.data.purchasable===false && !outsider.data.id);
  const quote=(await call("preflight",owner,body)).data;
  captureSchema("preflight","request",body);
  captureSchema("preflight","response",quote);
  check(name+" stages an evidence-bearing immutable result while checkout is closed",quote.eligible===true&&quote.purchasable===false&&quote.terms.price.amount===amounts[name]&&quote.resultSha256.length===64);
  check(name+" exact retry recovers its prior quote",(await call("preflight",owner,body)).data.id===quote.id);
  check(name+" closed origin rejects purchase",(await call(name,owner,{id:quote.id})).status===503);
  await mf.setOptions(opts(name,quote.id,owner,""));
  check(name+" pinned job stays closed before gateway confirmation",(await call("status",owner,{id:quote.id})).data.purchasable===false);
  await mf.setOptions(opts(name,quote.id,owner));
  check(name+" public status stays closed without verified transport",(await call("status",owner,{id:quote.id})).data.purchasable===false);
  check(name+" operator pin selects only the intended job in durable storage",(await ordersCall("status",owner,{id:quote.id})).data.purchasable===true);
  const wrong=await authorize(name,quote,{nonce:"0x"+"12".repeat(32)}),ok=await authorize(name,quote);
  const ready=(await ordersCall("preflight",owner,body)).data;
  const challenge={x402Version:2,resource:{url:api+name},accepts:[{scheme:"exact",network:"eip155:8453",asset,payTo:payee,
    amount:amounts[name],maxTimeoutSeconds:120,extra:{name:"USD Coin",version:"2"}}]};
  const payload=await createQuotePayload(challenge,ready,name,wallet);
  const detached=await authorize(name,quote,{nonce:"0x"+"34".repeat(32)});
  const unrelated={...ok,"payment-context":detached["payment-context"]};
  const blocked=await call(name,owner,{id:quote.id},unrelated);
  check(name+" authentic but unpaired buyer and gateway proofs withheld",blocked.status===503 && blocked.data.error==="gateway_authorization_binding_unavailable");
  Object.assign(ok,await mockHeaders(name,quote.policy,Buffer.from(JSON.stringify(payload)).toString("base64")));
  check(name+" SDK request signs the exact issued nonce",payload.payload.authorization.nonce===ready.authorizationNonce);
  for(const patch of [{id:crypto.randomUUID()},{resultSha256:"a".repeat(64)},{scopeSha256:"b".repeat(64)},{expiresAt:ready.expiresAt+1},
     {policy:"other"},{authorizationNonce:"0x"+"cd".repeat(32)},{purchasable:false}]){
    await assert.rejects(createQuotePayload(challenge,{...ready,...patch},name,wallet));
  }
  await assert.rejects(createQuotePayload(challenge,ready,name,privateKeyToAccount(generatePrivateKey())));
  if(name==="fit"){
    const secondOwner=scope();
    await mf.setOptions(opts(name,"",secondOwner));
    const second=(await call("preflight",secondOwner,body)).data;
    check("same price and payer on separate jobs produce different authorizations",second.id!==quote.id && second.authorizationNonce!==quote.authorizationNonce);
    await mf.setOptions(opts(name,second.id,secondOwner));
    check("authorization from the first quote cannot fulfill the second",(await call(name,secondOwner,{id:second.id},ok)).status===403);
    await mf.setOptions(opts(name,quote.id,owner));
  }
  check(name+" altered quote fields and unrelated signer refused before signing",true);
  check(name+" rejects unrelated signed authorization",(await call(name,owner,{id:quote.id},wrong)).status===403);
  check(name+" rejects another requester",(await call(name,scope(),{id:quote.id},ok)).status===404);
  check(name+" free result is withheld before purchase",(await call("result",owner,{id:quote.id})).status===409);
  check(name+" signed amount mismatch is rejected",(await call(name,owner,{id:quote.id},await authorize(name,quote,{value:"1"}))).status===403);
  check(name+" rejects payload changes to a frozen quote",(await call(name,owner,{id:quote.id,products:["other"]},ok)).status===400);
  check(name+" free paths cannot act as paid aliases",(await call(name+"?alternate=1",owner,{id:quote.id},ok)).status===404);
  const paid=await call(name,owner,{id:quote.id},ok);
  captureSchema(name,"response",paid.data);
  check(name+" delivered agreed result",paid.status===200&&paid.data.resultSha256===quote.resultSha256&&digest(paid.data.result)===quote.resultSha256&&paid.data.settlement==="unverified");
  if(name==="catalog")check("batch includes each real record, CSV, missing-field queue and the saving",paid.data.result.records.length===25&&paid.data.result.csv.split("\r\n").length===27&&paid.data.result.reviewQueue.length===25&&paid.data.result.saving==="0.50");
  if(name==="fit")check("AAA device and LR6 AA cell produce a blocking mismatch",paid.data.result.decision==="blocking_mismatch");
  if(name==="manual")check("CGV42 distinguishes 4 in total and 2 in each battery compartment",paid.data.result.record.power[0].quantity===4&&paid.data.result.record.setup.some(x=>x.quote.includes("each battery compartment")));
  if(name==="resolve")check("edition-dependent decision withholds a common size",paid.data.result.decision==="depends_on_edition"&&paid.data.result.findings.length===2);
  if(name==="cart")console.log("cart shopping",JSON.stringify(paid.data.result.plan.shopping));
  if(name==="cart")check("cart retains USB-C supply and setup evidence",/usb[ -]?c/i.test(JSON.stringify(paid.data.result.plan.shopping))&&paid.data.result.plan.shopping.some(x=>x.item==="AA"&&x.toBuy===3)&&paid.data.result.plan.shopping.some(x=>x.item==="D"&&x.toBuy===2)&&paid.data.result.evidence.length===3);
  check(name+" duplicate payment context yields no new result",(await call(name,owner,{id:quote.id},ok)).status===409);
  await mf.setOptions(opts());
  check(name+" interrupted response gives a free reconciliation path",(await call("result",owner,{id:quote.id})).status===202);
  const recovered=await call("result",owner,{id:quote.id,deliveryToken:paid.data.deliveryToken});
  captureSchema("result","response",recovered.data);
  check(name+" free recovery after closure",recovered.status===200&&digest(recovered.data.result)===quote.resultSha256);
  if(previous){
    await mf.setOptions(opts("","","","",previous));
    const prior=await call("result",owner,{id:quote.id,deliveryToken:paid.data.deliveryToken});
    check(name+" original result remains recoverable after rollback",prior.status===200 && digest(prior.data.result)===quote.resultSha256);
    const unchanged=(await call("preflight",originalOwner,originalInput)).data;
    check(name+" leaves the unrelated legacy order intact",unchanged.id===originalQuote.id && unchanged.resultSha256===originalQuote.resultSha256);
  }
 }
 for(const [label,b] of [
  ["unsupported manual",{offer:"manual",product:"UNKNOWN"}],["unknown accessory",{offer:"fit",product:"HVY77",accessory:"UNLISTED"}],
  ["unaccepted unresolved claim",{offer:"resolve",...samples.resolve,acceptUnresolved:false}],
  ["unrelated editions",{offer:"resolve",...samples.resolve,editions:["HVY77","73545"]}],
  ["duplicate catalog",{offer:"catalog",products:[...allSkus.slice(0,-1),allSkus[0]]}],["partial batch",{offer:"catalog",products:allSkus.slice(1)}],
  ["uncovered batch line",{offer:"catalog",products:[...allSkus.slice(1),"UNKNOWN"]}],["oversize cart",{offer:"cart",products:allSkus.slice(0,11)}]
 ]){
  const operator=scope();
  await mf.setOptions(opts(b.offer,"",operator));
  check(label+" produces no payable quote",(await call("preflight",operator,b)).data.eligible===false);
 }
 await mf.setOptions(opts());
 const intent=scope();const cheaper={offer:"cart",products:["80-548900","LER2938"],inventory:{AA:1}};
 const one=(await call("preflight",intent,cheaper)).data,two=(await call("preflight",intent,cheaper)).data;
 check("cheapest sufficient plan recovered on exact retry",one.terms.id==="plan" && one.terms.price.amount==="10000" && one.purchasable===false && !one.id && !two.id && two.terms.id===one.terms.id);
 const validate = `import json,sys
from jsonschema import Draft202012Validator
s=json.load(sys.stdin)
for row in s["rows"]:
 v=Draft202012Validator({"components":s["components"],"allOf":[row["schema"]]})
 errors=list(v.iter_errors(row["body"]))
 if errors: raise SystemExit(row["operation"]+" "+row["side"]+": "+str([list(e.path) for e in errors])+" "+str([e.validator for e in errors]))
`;
 execFileSync("python3",["-c",validate],{input:JSON.stringify({components:testedContract.components,rows:validateRows})});
 check(validateRows.length+" complete Worker bodies match the conditional OpenAPI contracts",validateRows.length===20);
 console.log(n+" commercial checks passed. Public HTTP withholds unbound payments. Positive fulfillment uses private test RPC, simulated gateway binding and an unfunded wallet.");
}finally{await mf.dispose();rmSync(temp,{recursive:true,force:true});}
