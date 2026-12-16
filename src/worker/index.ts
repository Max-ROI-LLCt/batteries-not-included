export { PilotDocument } from "../luxor/pilot-relay";
import { handleRequest, type AppEnv } from "./handler";
import { releaseObject } from "./release-monitor";
import { handleOps, isOps, type OpsEnv } from "./ops";
import { handleWebhook, type WebhookEnv } from "../linq/webhook";
import { handleBrain, type BrainEnv } from "./brain";
import { handleBoard, isBoardPath, type BoardEnv } from "./board";

export { AggregateStore } from "./storage";
export { ChatStore } from "../chat/store";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    // The Worker's typed bindings are narrower than the generated `Env` (secrets are optional strings).
    if(pathname==="/release-index.json" && (request.method==="GET" || request.method==="HEAD")){
      const record=await env.AGGREGATE.getByName(releaseObject).releaseIndex();
      return new Response(request.method==="HEAD"?null:JSON.stringify(record),{status:record.verified?200:503,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
    }
    if(pathname==="/ops/release-record" && request.method==="POST" && await isOps(request,env as unknown as OpsEnv)){
      const object=env.AGGREGATE.getByName(releaseObject);
      if(!await object.saveEventRelease(await request.json()))return Response.json({saved:false},{status:409});
      return Response.json({saved:true,release:await object.releaseIndex(true)});
    }
    if (pathname === "/linq/webhook") return handleWebhook(request, env as unknown as WebhookEnv, ctx);
    if (pathname === "/api/brain") return handleBrain(request, env as unknown as BrainEnv);
    if (isBoardPath(pathname)) return handleBoard(request, env as unknown as BoardEnv);
    if (pathname.startsWith("/ops/")) return handleOps(request, env as unknown as OpsEnv);
    return handleRequest(request, env as unknown as AppEnv);
  },
} satisfies ExportedHandler<Env>;
