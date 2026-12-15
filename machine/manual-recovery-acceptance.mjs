// Exercise the production job and SQLite workflow with a captured public PDF and native reading.
// The only provider substitution is the isolated reader; PDF.js and the Worker hash the real bytes.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {randomBytes,createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {build} from "esbuild";
import {Miniflare,convertV4MiniflareOptions} from "miniflare";
const [bundle,pdfFile,readingFile,publisher,document,edition,model,expected]=process.argv.slice(2);
assert.ok(expected,"Pass Worker bundle, PDF file, native reading, publisher URL, document URL, title, model, expected passage");
const root=fileURLToPath(new URL("../",import.meta.url));
const pdf=readFileSync(pdfFile),reading=JSON.parse(readFileSync(readingFile));
const sha=data=>createHash("sha256").update(data).digest("hex");
assert.equal(sha(pdf),reading.sha256);
const witnessCode=(await build({stdin:{contents:'export {readPhysicalPages} from "./src/lookup/verified-native-pages";',resolveDir:root},platform:"node",target:"es2022",format:"esm",write:false,bundle:true})).outputFiles[0].text;
const {readPhysicalPages}=await import("data:text/javascript;base64,"+Buffer.from(witnessCode).toString("base64"));
const independent=await readPhysicalPages(new Uint8Array(pdf),reading,8000);
assert.ok(independent);
const htmlArg=process.argv.indexOf("--publisher-html");
const publisherHtml=htmlArg>=0?readFileSync(process.argv[htmlArg+1],"utf8"):null;
const privateQualification=process.argv.includes("--qualification");
const refusal=process.argv.includes("--publisher-refusal");
const receipt=refusal?{ok:false,closed:false,url:document,stage:"acquisition",acquisition:{reason:"status",status:429,sessionCreated:false}}:{ok:true,closed:true,stage:"read",url:document,reading,independent,digest:sha(JSON.stringify([document,reading.sha256,reading.bytes,reading.pageCount,reading.coverMethod,reading.cover,reading.passages.map(p=>[p.page,p.method,p.facet,p.text])]))};
let reads=0,hasLink=false;
const interrupted=process.argv.includes("--lost-response");
const readerEntered=Promise.withResolvers(), releaseReader=Promise.withResolvers();
const parent="https://batteries.kinganlogic.com/readiness/api/v1/";
const key=randomBytes(32).toString("hex"),other=randomBytes(32).toString("hex");
const mf=new Miniflare(convertV4MiniflareOptions({workers:[
 {name:"machine",modules:true,script:readFileSync(bundle,"utf8"),compatibilityDate:"2026-12-01",durableObjects:{ORDERS:{className:"ReadinessOrders",useSQLite:true}},bindings:{PUBLIC_DELEGATION:"1",COMMERCIAL_ENABLED:"0",PUBLIC_MANUAL_MODE:privateQualification?"qualification":"enabled",PUBLIC_MANUAL_OWNER_SHA256:sha(key),PUBLIC_MANUAL_UNTIL:"2099-01-01T00:00:00Z"},serviceBindings:{MANUAL_READER:{name:"reader",entrypoint:"Reader"}},outboundService:req=>{
  assert.equal(req.method,"GET");
  if(req.url===document)return new Response(pdf,{headers:{"content-type":"application/pdf"}});
  assert.equal(req.url,publisher);
  if(publisherHtml)return new Response(publisherHtml,{headers:{"content-type":"text/html"}});
  return new Response("<html><title>"+edition+"</title>"+(hasLink?'<a href="'+new URL(document).pathname+'">Download instructions</a>':"")+"</html>",{headers:{"content-type":"text/html"}});
 }},
 {name:"reader",modules:true,compatibilityDate:"2026-12-01",script:'import {WorkerEntrypoint} from "cloudflare:workers"; export class Reader extends WorkerEntrypoint {async readPublicManual(url){return (await this.env.REPLAY.fetch("https://fixture.invalid/",{method:"POST",body:url})).json();}} export default {fetch(){return new Response(null,{status:404});}};',serviceBindings:{REPLAY:async req=>{assert.equal(await req.text(),document);reads++;readerEntered.resolve();
  if(interrupted)await releaseReader.promise;
  return Response.json(receipt);}}}
]}));

async function call(action,input,bearer=key,signal){
 const response=await mf.dispatchFetch(parent+action,{method:"POST",signal,headers:{authorization:"Bearer "+bearer,"content-type":"application/json"},body:JSON.stringify(input)});
 return {status:response.status,data:await response.json()};
}
async function initial(bearer) {
 const created=await call("delegate",{products:[publisher]},bearer);assert.equal(created.status,200);
 for(let i=0;i<30;i++){
  const q=await call("status",{id:created.data.id},bearer);
  if(q.data.status==="unresolved")return created.data.id;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 throw Error("Ordinary research did not finish");
}
try {
 const id=await initial(key);const scope={id,publisher,document,edition,model};
 assert.equal((await call("recover-research",scope,other)).status,404);
 assert.equal((await call("recover-research",{...scope,document:"https://unlisted.invalid/test.pdf"})).status,422);
 if(!publisherHtml)assert.equal((await call("recover-research",scope)).data.error,"publisher_link_unverified");
 assert.equal(reads,0);
 hasLink=true;
 let answer;
 if(interrupted) {
   const controller=new AbortController();
   const original=call("recover-research",scope,key,controller.signal).then(
     ()=>false,error=>error.name==="AbortError");
   const timer=setTimeout(()=>readerEntered.reject(Error("Reader never entered")),8000);
   try {
     await readerEntered.promise;
     controller.abort();
     assert.ok(await original,"The first client must actually lose the response");
     assert.equal((await call("status",{id})).data.status,"researching");
     assert.equal((await call("recover-research",scope)).data.status,"researching");
     assert.equal((await call("result",{id},other)).status,404);
     assert.equal(reads,1);
   } finally {clearTimeout(timer);releaseReader.resolve();}
   for(let n=0;n<40;n++){
     answer=await call("result",{id});
     if(answer.data.status!=="researching")break;
     await new Promise(resolve=>setTimeout(resolve,50));
   }
 } else answer=await call("recover-research",scope);
 assert.equal(answer.status,200);if(refusal) {
   assert.equal(answer.data.status,"failed");
   assert.ok(answer.data.issues.some(issue=>issue.includes("publisher rate-limited") && issue.includes("No sandbox was started")));
   assert.equal(answer.data.native,undefined);
 } else {
   assert.equal(answer.data.native?.documentSha256,reading.sha256,JSON.stringify(answer.data).slice(-1000));
   assert.ok(JSON.stringify(answer.data.result).includes(expected));
   if(publisherHtml){
     const product=answer.data.result.evidence[0];
     assert.equal(product.model,model);
     assert.equal(product.identity.state,"verified_document");
     const cells=product.sources.flatMap(s=>s.requirements?.batteries??[]);
     assert.ok(cells.some(b=>b.type==="AAA" && b.count===2 && b.included==="yes"));
     const citation=reading.passages.find(p=>p.facet==="power" && p.text.includes(expected));
     assert.ok(citation && JSON.stringify(answer.data.result).includes("PDF page "+citation.page));
     const need=answer.data.result.plan.shopping.find(line=>line.item==="AAA");
     assert.ok(!need || !need.toBuy,"Included demonstration cells must not force a replacement purchase");
     assert.match(JSON.stringify(answer.data.result),/demonstration purposes only/i);
   }else assert.ok(answer.data.result.plan.tonight.jobs.some(t=>t.job==="setup"));
 }
 assert.equal((await call("recover-research",{...scope,model:"Z100"})).status,publisherHtml?422:409);
 assert.deepEqual((await call("recover-research",scope)).data,answer.data);
 assert.deepEqual((await call("status",{id})).data,answer.data);
 assert.deepEqual((await call("result",{id})).data,answer.data);
 assert.equal((await call("result",{id},other)).status,404);
 const nextId=await initial(other);
 assert.equal((await call("recover-research",{...scope,id:nextId},other)).status,privateQualification?503:429);
 assert.equal(reads,1);
 if(interrupted)console.log("Client aborted before delivery; same-job polling recovered the verified result with one reader call.");
 console.log(refusal?"Publisher refusal disclosed, no sandbox or invented finding, exact retry and retrieval recovered original failure.": "Same job: ordinary unresolved, source confirmed, preparation changed, free retrieval and exact retry; isolation and daily capacity passed. One replayed reader call; zero hosted sessions.");
} finally { await mf.dispose(); }
