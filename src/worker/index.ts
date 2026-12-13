import { handleRequest, type AppEnv } from "./handler";
import { handleAdmin, type AdminEnv } from "./admin";
import { handleWebhook, type WebhookEnv } from "../linq/webhook";
import { handleBrain, type BrainEnv } from "./brain";
import { handleBoard, isBoardPath, type BoardEnv } from "./board";

export { AggregateStore } from "./storage";
export { ChatStore } from "../chat/store";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    // The Worker's typed bindings are narrower than the generated `Env` (secrets are optional strings).
    if (pathname === "/linq/webhook") return handleWebhook(request, env as unknown as WebhookEnv, ctx);
    if (pathname === "/api/brain") return handleBrain(request, env as unknown as BrainEnv);
    if (isBoardPath(pathname)) return handleBoard(request, env as unknown as BoardEnv);
    if (pathname.startsWith("/admin/")) return handleAdmin(request, env as unknown as AdminEnv);
    return handleRequest(request, env as unknown as AppEnv);
  },
} satisfies ExportedHandler<Env>;
