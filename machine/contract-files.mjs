// Export the same contract that the Worker serves. --check leaves the checkout unchanged.
import {build} from "esbuild";
import {readFileSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
const bundle=await build({stdin:{contents:'export {manifest,tools,instructions} from "./machine/contract";export {offerContracts} from "./machine/offer-contract"',resolveDir:process.cwd()},format:"esm",bundle:true,platform:"browser",write:false});
const {manifest,offerContracts,tools,instructions}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const openapi=offerContracts([]);
for(const [file,value] of Object.entries({"discovery.json":manifest,"openapi.json":openapi,"mcp-tools.json":tools,"guide.txt":instructions})){
 const path=resolve("machine",file),serialized=(typeof value==="string"?value:JSON.stringify(value,null,2))+"\n";
 if(process.argv.includes("--check")){
   if(readFileSync(path,"utf8")!==serialized)throw Error("Contract drift: "+file);
 }else writeFileSync(path,serialized);
}
