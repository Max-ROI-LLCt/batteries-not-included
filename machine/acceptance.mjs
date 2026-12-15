// Exercise the actual Worker, HTTP and SQLite DO. The only substituted dependency is the gateway signing-key response.
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
import {SignJWT,generateKeyPair,exportJWK} from "jose";
import {randomBytes,createHash} from "node:crypto";
import {readFileSync,writeFileSync,existsSync} from "node:fs";
import assert from "node:assert/strict";
const [bundle,out,historical]=process.argv.slice(2);
if(!out||existsSync(out))throw Error("Pass dry-built Worker and new output file");
const origin="https://batteries.kinganlogic.com/readiness",key=randomBytes(32).toString("hex");
const digest=s=>createHash("sha256").update(s).digest("hex");
const kp=await generateKeyPair("EdDSA",{extractable:true}),jwk={...await exportJWK(kp.publicKey),kid:"local",alg:"EdDSA"};
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:readFileSync(bundle,"utf8"),compatibilityDate:"2026-12-01",durableObjects:{ORDERS:{className:"ReadinessOrders",useSQLite:true}},
 bindings:{COMMERCIAL_ENABLED:"1",HUMAN_ENABLED:"1"},outboundService:async req=>{
  console.log("Fixture GET",req.url);assert.equal(req.url,"https://payments.cloudflare.com/certs");return Response.json({keys:[jwk]},{headers:{"cache-control":"public,max-age=60"}});
 }}));
const checks=[];
async function call(path,body,headers={},bearer=key){const response=await mf.dispatchFetch(origin+path,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+bearer,...headers},body:JSON.stringify(body)});assert.equal(response.headers.get("payment-response"),null);assert.equal(response.headers.get("payment-settlement"),null);const value=await response.json();if(response.status>=400)console.log(path,response.status,value.error);return {code:response.status,value};}
async function token(aud=origin+"/api/v1/plan",amount="10000"){return new SignJWT({scheme:"exact",amount}).setProtectedHeader({alg:"EdDSA",kid:"local"}).setAudience(aud).setIssuedAt().setNotBefore("0s").setExpirationTime("2m").sign(kp.privateKey);}
const check=(label,yes)=>{assert.ok(yes,label);checks.push(label);};
try{
 const publicManifest=new URL("/evidence/manifest.json",origin);
 const proof=await mf.dispatchFetch(publicManifest);
 const expectedManifest=readFileSync(new URL("./public/evidence/manifest.json",import.meta.url),"utf8");
 check("Proof manifest matches the reviewed download bytes without the static-asset binding",proof.status===200 && await proof.text()===expectedManifest);
 const metadata=await mf.dispatchFetch(publicManifest,{method:"HEAD"});
 check("Free metadata check returns JSON headers and an empty body",metadata.status===200 && metadata.headers.get("content-type").includes("application/json") && await metadata.text()==="");
 const entry=await (await mf.dispatchFetch(origin+"/.well-known/mcp.json")).json();check("Free machine entrance",entry.name==="com.kinganlogic/batteries-not-included");
 const release=await (await mf.dispatchFetch(origin+"/version")).json();
 const tools=await call("/mcp",{jsonrpc:"2.0",id:1,method:"tools/list"});check("MCP discovery",tools.value.result.tools.length>=3);
 const missing=await call("/api/v1/preflight",{products:["unidentified camera"]});check("Unsupported purchase declined before payment",missing.value.eligible===false);
 const input={products:["80-548900","LER2938"],inventory:{AA:1,AAA:2},tools:[]};
 const quote=await call("/api/v1/preflight",input);check("Exact editions eligible",quote.value.eligible);
 const id=quote.value.id,b={id},terms={"bni-policy":quote.value.policy};
 if(historical!=="--historical"){
  check("An unsigned legacy intent cannot open a paid route on the new seller",(await call("/api/v1/plan",b,terms)).value.error==="automatic_settlement_required");
  const ns=await mf.getDurableObjectNamespace("ORDERS");
  await assert.rejects(ns.getByName("v1").reconcile(id,"0x"+"ab".repeat(32)));
  check("An internal transaction claim cannot grant free result recovery",(await call("/api/v1/result",b)).code===409);
  const preview=await call("/api/v1/preflight",{offer:"manual",product:"CGV42"},{},randomBytes(32).toString("hex"));
  check("Public preview is eligible and has no paid reservation",preview.value.eligible && preview.value.purchasable===false && !preview.value.id);
  writeFileSync(out,JSON.stringify({category:"actual closed Worker, current free scope and legacy migration checks",recordedAt:new Date().toISOString(),implementationSha256:digest(readFileSync(bundle)),sourceSha256:release.sourceSha256,checks})+"\n");
 }else{
 const retry=(await call("/api/v1/preflight",input)).value;
 check("Preflight retry preserves job",retry.id===id);
 check("Preflight commits to one digest and discloses scope limitations",/^[a-f0-9]{64}$/.test(retry.resultSha256) && retry.resultSha256===quote.value.resultSha256 && retry.limitations.length>0);
 check("An eligible quote cannot disclose a delivery",(await call("/api/v1/result",b)).code===409);
 check("Unknown replacement product cannot override a bound intent",(await call("/api/v1/preflight",{products:["unknown edition"]})).code===409);
 check("Job cannot change before checkout",(await call("/api/v1/preflight",{...input,tools:["ruler"]})).code===409);
 check("Missing gateway signature",(await call("/api/v1/plan",b,terms)).code===402);
 check("Wrong amount rejected",(await call("/api/v1/plan",b,{...terms,"payment-context":await token(undefined,"1")})).code===402);
 check("Wrong audience rejected",(await call("/api/v1/plan",b,{...terms,"payment-context":await token(origin+"/other")})).code===402);
 const seconds=Math.floor(Date.now()/1000);
 for(const [label,changes] of [
  ["Expired gateway authorization",{exp:seconds-1,iat:seconds-100,nbf:seconds-100}],
  ["Not-yet-valid authorization",{nbf:seconds+20}],
  ["Stale issued time",{iat:seconds-400}],
  ["Wrong pricing scheme",{scheme:"upto"}],
  ["Noncanonical audience array",{aud:[origin+"/api/v1/plan"]}],
  ["Numeric amount rejected",{amount:10000}]
 ]){
  const claims={iat:seconds,nbf:seconds,exp:seconds+90,aud:origin+"/api/v1/plan",amount:"10000",scheme:"exact",...changes};
  const signed=await new SignJWT(claims).setProtectedHeader({alg:"EdDSA",kid:"local"}).sign(kp.privateKey);
  check(label,(await call("/api/v1/plan",b,{...terms,"payment-context":signed})).code===402);
 }
 const other=await generateKeyPair("EdDSA");
 const untrusted=await new SignJWT({scheme:"exact",amount:"10000"}).setProtectedHeader({alg:"EdDSA",kid:"local"}).setAudience(origin+"/api/v1/plan").setIssuedAt().setNotBefore("0s").setExpirationTime("2m").sign(other.privateKey);
 check("Untrusted signer rejected",(await call("/api/v1/plan",b,{...terms,"payment-context":untrusted})).code===402);
 const auth={...terms,"payment-context":await token()};
 check("Missing policy rejected",(await call("/api/v1/plan",b,{"payment-context":auth["payment-context"]})).code===428);
 check("Changed policy rejected",(await call("/api/v1/plan",b,{...auth,"bni-policy":"other"})).code===428);
 check("Checkout cannot change the quoted payload",(await call("/api/v1/plan",{...b,tools:["ruler"]},auth)).code===400);
 const race=await Promise.all([call("/api/v1/plan",b,auth),call("/api/v1/plan",b,auth)]);
 check("One successful origin response under concurrent delivery",race.map(r=>r.code).sort().join()==="200,409");
 const buyer2=randomBytes(32).toString("hex");
 const second=await call("/api/v1/preflight",input,{},buyer2);
 check("One gateway authorization cannot execute another eligible job",(await call("/api/v1/plan",{id:second.value.id},auth,buyer2)).code===409);
 check("Second job stays undelivered",(await call("/api/v1/result",{id:second.value.id},{},buyer2)).code===409);
 const receipt=race.find(r=>r.code===200).value;
 check("Origin receipt binds to the deployed source fingerprint",/^[0-9a-f]{64}$/.test(receipt.sourceSha256) && receipt.sourceSha256===release.sourceSha256);
 check("Delivered bytes match the preflight commitment",receipt.resultSha256===quote.value.resultSha256 && receipt.quotedSourceSha256===release.sourceSha256);
 const result=receipt.result;console.log("Household",JSON.stringify({shopping:result.plan.shopping,tools:result.plan.tools,prep:result.plan.tonight}));
 check("Engine deducts both stocks",result.plan.shopping.some(r=>r.item==="AA"&&r.toBuy===3)&&result.plan.shopping.some(r=>r.item==="AAA"&&r.toBuy===3));
 check("Shared installation tool",result.plan.tools.some(t=>t.name==="phillips screwdriver"&&!t.owned));
 check("Byte digest of delivered payload",digest(JSON.stringify(result))===receipt.resultSha256);
 check("Free status and private result",(await call("/api/v1/status",b)).code===200 && (await call("/api/v1/result",b,{},randomBytes(32).toString("hex"))).code===404);
 check("Ambiguous settlement held for reconciliation",(await call("/api/v1/result",b)).code===202);
 const recover={...b,deliveryToken:receipt.deliveryToken};check("Free recovered original",(await call("/api/v1/result",recover)).value.resultSha256===receipt.resultSha256);
 const share=(await call("/api/v1/share-result",recover)).value;
 check("Explicit free agent grant is scoped to the original result",(await call("/api/v1/shared-result",{}, {},share.token)).value.resultSha256===receipt.resultSha256);
 check("Agent grant cannot alter the job",(await call("/api/v1/clarify",{...b,field:"AA"},{},share.token)).code===404);
 const clarify=await call("/api/v1/clarify",{...recover,field:"phillips screwdriver"});
 check("An invitation does not send a message",clarify.value.instruction?.includes("SHARE"));
 const doNamespace=await mf.getDurableObjectNamespace("ORDERS");
 const stub=doNamespace.get(doNamespace.idFromName("v1"));
 const invitation=clarify.value.instruction.match(/SHARE ([a-f0-9]{24})/)[1];
 check("Clarification explicitly names the field", (await stub.human("synthetic-chat-A","SHARE "+invitation)).includes("phillips screwdriver"));
 check("Different chat cannot claim the job",(await stub.human("synthetic-chat-B","CONFIRM "+invitation+" yes")).includes("unavailable"));
 check("Same chat consents to sharing one answer",(await stub.human("synthetic-chat-A","CONFIRM "+invitation+" yes")).includes("shared with that job"));
 await stub.human("synthetic-chat-A","CONFIRM "+invitation+" yes");
 const after=(await call("/api/v1/result",recover)).value;
 check("Revised plan marks tool owned and retains original purchase digest",after.adjusted.result.plan.tools[0].owned && after.resultSha256===receipt.resultSha256);
 await stub.reconcile(id,"0x"+"ab".repeat(32));
 check("Simulated private settlement reconciliation permits free interrupted-response recovery",(await call("/api/v1/result",b)).value.resultSha256===receipt.resultSha256);
 const record={category:"local Workerd and SQLite with simulated gateway signing",recordedAt:new Date().toISOString(),implementationSha256:digest(readFileSync(bundle)),sourceSha256:release.sourceSha256,version:"0.1.0",input,result,resultSha256:receipt.resultSha256,checks,settlement:null,adoption:false,liveMessages:0,hostedLuxor:0};
 writeFileSync(out,JSON.stringify(record,null,2)+"\n");
 }
}finally{await mf.dispose();}
