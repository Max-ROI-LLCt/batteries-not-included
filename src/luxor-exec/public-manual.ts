import {createHash} from "node:crypto";
import {copyFile,mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {LuxorSandbox} from "@luxorai/sandbox";
import {verifySignature} from "../luxor/protocol";
import {manufacturerManual} from "../luxor/public-manual";
import {readPhysicalPages} from "../lookup/verified-native-pages";
import type {NativeReceipt} from "../luxor/native";
import {acquireManual} from "./acquire-manual";

type Event = {body?:string;headers?:Record<string,string>;isBase64Encoded?:boolean;requestContext?:{http?:{method?:string}}};
const reply=(statusCode:number,data:unknown)=>({statusCode,headers:{"content-type":"application/json"},body:JSON.stringify(data)});
const digest=(bytes:Uint8Array)=>createHash("sha256").update(bytes).digest("hex");
export async function publicManualHandler(event:Event){
  const body=event.body??"", headers=Object.fromEntries(Object.entries(event.headers??{}).map(([k,v])=>[k.toLowerCase(),v]));
  if(event.requestContext?.http?.method!=="POST" || event.isBase64Encoded || body.length>900 || !process.env.EXEC_SECRET ||
      !await verifySignature(process.env.EXEC_SECRET,headers["x-bni-ts"],headers["x-bni-sig"],body,Date.now()))return reply(401,{error:"authorization_required"});
  let packet;try{packet=JSON.parse(body);}catch{return reply(400,{error:"invalid_request"});}
  if (packet?.v === 3 && packet.kind === "session_receipt") {
    if (Object.keys(packet).length !== 3 || typeof packet.session !== "string" ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(packet.session)) return reply(422,{error:"invalid_session"});
    if (!process.env.LUXOR_API_KEY) return reply(503,{error:"receipt_unavailable"});
    const sdk = new LuxorSandbox({apiKey:process.env.LUXOR_API_KEY});
    try {
      // Control-plane cost retrieval only. Never create, open, attach to or restart a VM.
      const cost = await sdk.getSessionCost(packet.session);
      if (cost.sessionId !== packet.session) return reply(503,{error:"receipt_unavailable"});
      return reply(200,{status:cost.status, listPriceUsd:cost.totalUsd ?? null,
        billedRunningSeconds:cost.billedRunningSeconds, billedPausedSeconds:cost.billedPausedSeconds,
        asOf:cost.asOf ?? null, lines:cost.lines.map(line => ({item:line.item, amountUsd:line.amountUsd,
          startedAt:line.startedAt ?? null, endedAt:line.endedAt ?? null}))});
    } catch { return reply(503,{error:"receipt_unavailable"}); }
    finally { sdk.close(); }
  }
  const target=manufacturerManual(packet?.url);
  if(!target || packet.v!==3 || packet.kind!=="public_manual" || Object.keys(packet).length!==3)return reply(422,{error:"unsupported_source"});
  if(!process.env.LUXOR_API_KEY || Number(process.env.AWS_LAMBDA_FUNCTION_MEMORY_SIZE)<512)return reply(503,{error:"reader_unavailable"});
  const acquired=await acquireManual(target.href,process.env.EXEC_SECRET);
  if(!acquired.ok || acquired.contentType!=="application/pdf" || new TextDecoder().decode(acquired.bytes.subarray(0,5))!=="%PDF-"){
    const reason=acquired.ok?"invalid_document":acquired.reason;
    const status=!acquired.ok && acquired.reason==="status"?acquired.httpStatus:null;
    console.log(JSON.stringify({event:"manual_acquisition",reason,status,sessionCreated:false}));
    return reply(200,{ok:false,closed:false,url:target.href,stage:"acquisition",acquisition:{reason,status,sessionCreated:false}});
  }
  const base=process.env.LAMBDA_TASK_ROOT??".", root=await mkdtemp(join(tmpdir(),"bni-manual-"));
  const sdk=new LuxorSandbox({apiKey:process.env.LUXOR_API_KEY});
  try{
    const reference=JSON.parse(await readFile(join(base,"reference.json"),"utf8"));
    const reader=await readFile(join(base,"public-reader.py"));
    await Promise.all([copyFile(join(base,"runtime.whl"),join(root,"runtime.whl")),writeFile(join(root,"reader.py"),reader,{mode:0o600}),writeFile(join(root,"source.pdf"),acquired.bytes,{mode:0o600})]);
    // Reuse the hash-verified, offline guest transport already serving the original pilot.
    const {readPortable}=await import(new URL("./portable.mjs",import.meta.url).href);
    const result:NativeReceipt=await readPortable(sdk,{url:target.href,bytes:acquired.bytes.length,sha256:acquired.sha256,readerSha256:digest(reader),wheelSha256:reference.wheelSha256},root);
    const observation:{status:string;totalUsd?:string;runningSeconds?:number}={status:"unknown"};
    if(result.closed && result.sessionId){
      try{
        const cost=await sdk.getSessionCost(result.sessionId);
        observation.status=cost.status;observation.totalUsd=cost.totalUsd;observation.runningSeconds=cost.billedRunningSeconds;
      }catch{ /* Provider billing can arrive after termination. */ }
    }
    console.log(JSON.stringify({event:"public_manual",stage:result.stage,closed:result.closed,sessionId:result.sessionId,elapsedMs:result.elapsedMs,documentSha256:acquired.sha256,charge:observation}));
    const independent=result.ok && result.closed && result.reading?await readPhysicalPages(acquired.bytes,result.reading,5000):undefined;
    return reply(200,{...result,independent,charge:observation});
  }finally{sdk.close();await rm(root,{recursive:true,force:true});}
}
