// Exercise the persistent release checker through actual Worker HTTP and a named SQLite object.
import assert from "node:assert/strict";
import {build} from "esbuild";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
const version="718c0155-f994-4a0f-918e-3757003ed347";
const script=await build({stdin:{contents:`import {AggregateStore} from "./src/worker/storage"; export {AggregateStore}; export default {async fetch(req,env){return Response.json(await env.AGGREGATE.getByName("public-release-readback-v1").releaseIndex(new URL(req.url).pathname==="/force"))}}`,resolveDir:process.cwd()},format:"esm",platform:"browser",bundle:true,external:["cloudflare:workers"],write:false});
let disagree=false;
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:script.outputFiles[0].text,compatibilityDate:"2026-12-01",durableObjects:{AGGREGATE:{className:"AggregateStore",useSQLite:true}},bindings:{RELEASE:{id:version},DEPLOYED_SOURCE_SHA:"a".repeat(40)},serviceBindings:{MACHINE_DOCUMENTS:req=>{
 const path=new URL(req.url).pathname;
 if(path.endsWith("/version"))return Response.json({version:"0.1.0",workerVersionId:version,sourceSha256:"b".repeat(64)});
 if(path.endsWith("/pricing"))return Response.json({offers:[{id:"cart",checkoutEnabled:true}],walletAuthorization:{version:"r10-native-3",clientSha256:"c".repeat(64)}});
 if(path.endsWith("/settlement-summary"))return Response.json({minimumPublishedCohort:10,technicalQualifications:[]});
 if(path.endsWith("/mcp"))return Response.json({result:{content:[{text:JSON.stringify({accepting:disagree?[]:[{id:"cart"}]})}]}});
 throw Error("unexpected host or path");
}}}));
try{
 const first=await (await mf.dispatchFetch("https://test/index")).json();
 assert.equal(first.check.state,"verified");assert.deepEqual(first.verified.openOffers,["cart"]);assert(Date.parse(first.check.nextRunUtc)>Date.now());
 disagree=true;
 const second=await (await mf.dispatchFetch("https://test/force")).json();
 assert.equal(second.check.state,"stale");assert.equal(second.check.reason,"pricing_mcp_disagreement");assert.deepEqual(second.verified,first.verified);
 assert(Date.parse(second.check.nextRunUtc)<Date.now()+121000);
 disagree=false;
 const restored=await (await mf.dispatchFetch("https://test/force")).json();assert.equal(restored.check.state,"verified");
 console.log("Passed actual Worker+Durable Object release readback, persisted cursor, bounded retry, retained last verified index and recovered read.");
}finally{await mf.dispose();}
