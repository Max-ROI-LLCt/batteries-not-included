// Exact-match public reference intake. This route never sends an image to another provider.
import refs from "./public-image-index.json";
import {sha} from "./payment";
export async function publicImage(req:Request){
 const mime=req.headers.get("content-type")?.split(";")[0];
 if(!["image/jpeg","image/png","image/webp"].includes(mime??""))return {status:415,value:{error:"unsupported_image_format"}};
 const reader=req.body?.getReader();if(!reader)return {status:400,value:{error:"empty_image"}};
 const chunks:Uint8Array[]=[];let size=0;
 for(;;){const r=await reader.read();if(r.done)break;size+=r.value.length;
  if(size>2_000_000){await reader.cancel();return {status:413,value:{error:"image_size"}};}chunks.push(r.value);}
 const b=new Uint8Array(size);let offset=0;for(const c of chunks){b.set(c,offset);offset+=c.length;}
 const digest=await sha(b),match=refs.find(row=>row.sha256===digest);
 return {status:200,value:match?{state:"public_reference_match",name:match.name,source:match.source,method:"identical_image_bytes",requirements:"unverified"}:
  {state:"unresolved",method:"public_reference_fingerprint",next:"Send a product name, visible model or public publisher link.",requirements:"unverified"}};
}
