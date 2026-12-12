import { handleRequest, type AppEnv } from "./handler";

export { AggregateStore } from "./storage";

export default {
  async fetch(request: Request, env: Env & Partial<Pick<AppEnv, "LINQ_PHONE_NUMBER">>): Promise<Response> {
    return handleRequest(request, env as unknown as AppEnv);
  },
} satisfies ExportedHandler<Env>;
