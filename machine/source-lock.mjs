// Fingerprint the deployed import graph plus the configuration, agent and static portfolio.
import {build} from "esbuild";
import {readFileSync,readdirSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
const hash=value=>createHash("sha256").update(value).digest("hex");
const {metafile}=await build({entryPoints:["machine/worker.ts"],metafile:true,preserveSymlinks:true,bundle:true,write:false,platform:"browser",external:["cloudflare:workers"]});
const files=new Set(Object.keys(metafile.inputs).filter(p=>p!=="machine/source-lock.json"));
for(const path of ["machine/public/readiness/buyer/r10.zip","machine/public/readiness/buyer/r10-native.zip","machine/public/readiness/buyer/wallet-verifier-native.mjs","machine/public/readiness/buyer/r10-smart.zip","machine/public/readiness/buyer/r10-smart-reviewed.zip","machine/public/readiness/buyer/wallet-verifier-reviewed.mjs","machine/public/readiness/buyer/wallet-verifier.mjs","machine/wrangler.jsonc","machine/package-lock.json","machine/agent/agent.py","machine/agent/readiness.py","machine/agent/conversation.py","machine/agent/edition_facts.py","machine/agent/requirements.txt","machine/agent/AGENT-PROFILE.txt","machine/agent/profile.json"])files.add(path);
for(const entry of readdirSync("machine/public/evidence",{withFileTypes:true})){
  if(entry.isFile())files.add("machine/public/evidence/"+entry.name);
  else if(entry.isDirectory() && entry.name==="qualifications"){
    for(const file of readdirSync("machine/public/evidence/qualifications",{withFileTypes:true})){
      if(!file.isFile() || !/^(fit|manual|cart|resolve|catalog)-0x[a-f0-9]{64}\.json$/.test(file.name))throw Error("Unexpected qualification asset");
      files.add("machine/public/evidence/qualifications/"+file.name);
    }
  }else throw Error("Unexpected public asset");
}
const entries=[...files].sort().map(file=>[file,hash(readFileSync(file))]);
const text=JSON.stringify({algorithm:"SHA-256 over ordered path and SHA-256 pairs",files:entries.length,sha256:hash(JSON.stringify(entries))},null,2)+"\n";
if(process.argv.includes("--check")){
 if(text!==readFileSync("machine/source-lock.json","utf8"))throw Error("Source, configuration, agent or portfolio drift");
}else writeFileSync("machine/source-lock.json",text);
