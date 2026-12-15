import {fetchDocument} from "../lookup/page";
import {sign} from "../luxor/protocol";
import {manufacturerManual,manualByteEndpoint,manualByteLimit,manualByteScope} from "../luxor/public-manual";

export async function acquireManual(source:string,secret:string,transport:typeof fetch=fetch) {
  const target=manufacturerManual(source);
  if (!target) return {ok:false,reason:"url"} as const;
  // First acquire through the same bounded Worker publisher path. Only a public-source URL
  // crosses the signed Lambda request; the PDF streams over HTTPS instead of inline JSON.
  const ts=Math.floor(Date.now()/1000);
  const signature=await sign(secret,ts,manualByteScope(target.href));
  return fetchDocument(target.href,{maxBytes:manualByteLimit,timeoutMs:12000,maxRedirects:0},async (_source,init)=>{
    const response=await transport(manualByteEndpoint,{method:"POST",redirect:"manual",signal:init?.signal,
      headers:{"x-bni-public-source":target.href,"x-bni-ts":String(ts),"x-bni-sig":signature}});
    if(response.headers.get("x-bni-public-source")!==target.href){
      await response.body?.cancel();
      return new Response(null,{status:502});
    }
    return response;
  });
}
