import agentRelease from "../src/worker/agent-release.json" with {type:"json"};
import {readFileSync} from "node:fs";
// Exercise the persistent release checker through actual Worker HTTP and a named SQLite object.
import assert from "node:assert/strict";
import {build} from "esbuild";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
const version="718c0155-f994-4a0f-918e-3757003ed347";
const script=await build({stdin:{contents:`import {AggregateStore} from "./src/worker/storage"; export {AggregateStore}; export default {async fetch(req,env){return Response.json(await env.AGGREGATE.getByName("public-release-readback-v1").releaseIndex(new URL(req.url).pathname==="/force"))}}`,resolveDir:process.cwd()},format:"esm",platform:"browser",bundle:true,external:["cloudflare:workers"],write:false});
let agentChanged=false, wrongOwner=false, apiLimited=false;
let disagree=false, wrongTerms=false, wrongEvidence=false, githubOffline=false;
const offer={id:"cart",checkoutEnabled:true,operation:"https://batteries.kinganlogic.com/readiness/api/v1/cart",amountAtomic:"200000",price:"0.20"};
const evidence={minimumPublishedCohort:10,technicalQualifications:[]};
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:script.outputFiles[0].text,compatibilityDate:"2026-12-01",durableObjects:{AGGREGATE:{className:"AggregateStore",useSQLite:true}},bindings:{RELEASE:{id:version},DEPLOYED_SOURCE_SHA:"a".repeat(40)},outboundService:req=>{
 if(githubOffline)return new Response(null,{status:503});
 const u=new URL(req.url);
 if(u.hostname==="agentverse.ai" && u.pathname==="/v1/search/agents/"+agentRelease.address)return Response.json({address:agentRelease.address,handle:agentRelease.handle,status:"active",readme:agentChanged?"changed guide":readFileSync(new URL("./fixtures/agentverse-guide.md",import.meta.url),"utf8")});
 if(u.hostname==="api.github.com" && u.pathname==="/repositories/1494434707")return apiLimited?new Response(null,{status:403}):Response.json({id:1494434707,full_name:"Max-ROI-LLCt/batteries-not-included",html_url:"https://github.com/Max-ROI-LLCt/batteries-not-included",owner:{id:307959118,type:wrongOwner?"User":"Organization",login:"Max-ROI-LLCt"}});
 if(u.hostname==="github.com" && u.pathname==="/Max-ROI-LLCt/batteries-not-included"){
   const tags={repository_id:"1494434707",repository_nwo:"Max-ROI-LLCt/batteries-not-included",user_id:wrongOwner?"1":"307959118",user_login:"Max-ROI-LLCt"};
   return new Response("<html><head>"+Object.entries(tags).map(([k,v])=>'<meta name="octolytics-dimension-'+k+'" content="'+v+'">').join("")+"</head></html>",{headers:{"content-type":"text/html"}});
 }
 if(u.hostname==="github.com" && u.pathname.endsWith(".git/info/refs"))return new Response("001e# service=git-upload-pack\n00000000\n003d"+"d".repeat(40)+" refs/heads/main\n0000",{headers:{"content-type":"application/x-git-upload-pack-advertisement"}});
 if(u.hostname==="raw.githubusercontent.com" && u.pathname.endsWith("/"+"d".repeat(40)+"/package.json"))return Response.json({name:"batteries-not-included",version:"0.10.1"});
 throw Error("unexpected public source lookup");
},serviceBindings:{MACHINE_DOCUMENTS:req=>{
 const path=new URL(req.url).pathname;
 if(path.endsWith("/version"))return Response.json({version:"0.1.0",workerVersionId:version,sourceSha256:"b".repeat(64)});
 if(path.endsWith("/pricing"))return Response.json({offers:[offer],walletAuthorization:{version:"r10-native-3",clientSha256:"c".repeat(64)}});
 if(path.endsWith("/settlement-summary"))return Response.json(evidence);
 if(path.endsWith("/mcp"))return Response.json({result:{content:[{text:JSON.stringify({accepting:disagree?[]:[{id:"cart",operation:offer.operation,price:{amount:wrongTerms?"1":offer.amountAtomic,decimal:offer.price}}],settlementEvidence:wrongEvidence?{}:evidence})}]}});
 throw Error("unexpected host or path");
}}}));
try{
 const first=await (await mf.dispatchFetch("https://test/index")).json();
 assert.equal(first.check.state,"verified",JSON.stringify(first.check));assert.deepEqual(first.verified.openOffers,["cart"]);assert(Date.parse(first.check.nextRunUtc)>Date.now());
 assert.equal(first.verified.agentverse.hostedReadback.revision,agentRelease.hostedReadback.revision);
 assert.equal(first.verified.agentverse.guideCheck.state,"verified");
 disagree=true;
 const second=await (await mf.dispatchFetch("https://test/force")).json();
 assert.equal(second.check.state,"stale");assert.equal(second.check.reason,"pricing_mcp_disagreement");assert.deepEqual(second.verified,first.verified);
 assert(Date.parse(second.check.nextRunUtc)<Date.now()+121000);
 disagree=false;
 for(const failure of ["offer_terms_disagreement","settlement_mcp_disagreement"]){
   wrongTerms=failure==="offer_terms_disagreement";wrongEvidence=failure==="settlement_mcp_disagreement";
   const check=await (await mf.dispatchFetch("https://test/force")).json();
   assert.equal(check.check.reason,failure);assert.deepEqual(check.verified,first.verified);
 }
 wrongEvidence=false;githubOffline=true;
 const partial=await (await mf.dispatchFetch("https://test/force")).json();
 assert.equal(partial.check.state,"partial");assert.equal(partial.verified.githubCheck.state,"stale");
 assert.deepEqual(partial.verified.github,first.verified.github);assert.deepEqual(partial.verified.machine,first.verified.machine);
 assert(Date.parse(partial.check.nextRunUtc)<Date.now()+601000);
 githubOffline=false;
 const restored=await (await mf.dispatchFetch("https://test/force")).json();assert.equal(restored.check.state,"verified");
 apiLimited=true;
 const underQuota=await (await mf.dispatchFetch("https://test/force")).json();
 assert.equal(underQuota.check.state,"verified");
 wrongOwner=true;
 const ownerMismatch=await (await mf.dispatchFetch("https://test/force")).json();
 assert.equal(ownerMismatch.check.state,"partial");assert.equal(ownerMismatch.verified.github.repositoryId,1494434707);
 assert.deepEqual(ownerMismatch.verified.github,first.verified.github);
 wrongOwner=false;
 agentChanged=true;
 const drift=await (await mf.dispatchFetch("https://test/force")).json();
 assert.equal(drift.check.state,"partial");assert.equal(drift.check.reason,"agentverse_profile_unavailable_or_changed");
 assert.deepEqual(drift.verified.agentverse.hostedReadback,first.verified.agentverse.hostedReadback);
 assert.equal(drift.verified.agentverse.guideCheck.lastVerifiedAt,ownerMismatch.verified.agentverse.guideCheck.lastVerifiedAt);
 console.log("Passed actual Worker+Durable Object release readback, persisted cursor, bounded retry, retained last verified index and recovered read.");
}finally{await mf.dispose();}
