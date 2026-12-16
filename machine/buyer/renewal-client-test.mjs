// Exercise the exact distributed R10 client, including its on-disk replacement guard.
import assert from "node:assert/strict";
import {execFileSync,spawnSync} from "node:child_process";
import {createHash,randomUUID} from "node:crypto";
import {existsSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const here=fileURLToPath(import.meta.url);
if(process.argv[1]!==here){
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,"https://batteries.kinganlogic.com/readiness/api/v1/preflight");
  assert.equal(options.method,"POST");
  assert.equal(options.headers["PAYMENT-SIGNATURE"],undefined);
  return Response.json(JSON.parse(readFileSync(process.env.BNI_TEST_QUOTE,"utf8")));
 };
}else{
 const dir=mkdtempSync(join(tmpdir(),"bni-kit-renewal-"));
 const fixture=join(dir,"response.json");
 try{
  execFileSync("unzip",["-q","machine/public/readiness/buyer/r10.zip","-d",dir]);
  symlinkSync(fileURLToPath(new URL("./node_modules",import.meta.url)),join(dir,"buyer/node_modules"),"dir");
  const run=(...args)=>spawnSync(process.execPath,["--import",here,join(dir,"buyer/client.mjs"),...args],{
   encoding:"utf8",env:{...process.env,BNI_TEST_QUOTE:fixture}});
  const hash=value=>createHash("sha256").update(value).digest("hex");
  const canonical=value=>Array.isArray(value)?value.map(canonical):value && typeof value==="object"?
   Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  const payer="0x"+"12".repeat(20);
  for(const lock of [null,"attempt.json","authorization-fields.json"]){
   const job=join(dir,lock??"unsigned");
   const init=run("init",job,"fit",payer);assert.equal(init.status,0,init.stderr);
   const path=name=>join(job,name);
   const credential=readFileSync(path("job.json"),"utf8");
   const request=JSON.parse(credential).input;
   const expired={id:randomUUID(),terms:{id:"fit"},policy:"bni-fit-1",eligible:true,purchasable:true,status:"offer_quote",
    scopeSha256:hash(JSON.stringify(canonical(request))),resultSha256:hash("fixture"),authorizationNonce:"0x"+hash("expired"),expiresAt:Date.now()-60000};
   for(const name of ["original.json","quote.json","challenge.json","approval-template.json","approval.json"]){
    writeFileSync(path(name),JSON.stringify(expired),{mode:0o600});
   }
   if(lock)writeFileSync(path(lock),"{}",{mode:0o600});
   const fresh={...expired,id:randomUUID(),authorizationNonce:"0x"+hash("fresh"),expiresAt:Date.now()+7200000};
   writeFileSync(fixture,JSON.stringify(fresh));
   const reload=run("preflight",job);
   if(lock){
    assert.notEqual(reload.status,0);assert.match(reload.stderr,/Recover that job/);assert(existsSync(path(lock)));
    assert.equal(JSON.parse(readFileSync(path("original.json"))).id,expired.id);
   }else{
    assert.equal(reload.status,0,reload.stderr);
    assert(existsSync(path("expired-"+expired.id+"/approval.json")));
    assert.deepEqual(JSON.parse(readFileSync(path("quote.json"))),fresh);
    assert.equal(existsSync(path("approval.json")),false);
    const again=run("preflight",job);assert.equal(again.status,0,again.stderr);
   }
   assert.equal(readFileSync(path("job.json"),"utf8"),credential);
  }
  console.log("PASS original distributed R10 client archives an expired unsigned quote, accepts a two-hour replacement, preserves credentials, and refuses replacement with either payment journal.");
 }finally{rmSync(dir,{recursive:true,force:true});}
}
