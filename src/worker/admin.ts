// Owner diagnostics. NEVER reveals credentials: responses carry configuration booleans, public vars and aggregate
// measurements only. Fail-closed and invisible: if ADMIN_TOKEN is unset, too short, or the bearer token does not
// match, every /admin/* path answers an ordinary 404. Not listed in llms.txt/robots.txt.
//
// The temporary build-time routes (model benchmark, search probe, lookup probe, webhook registration, owner-chat
// inspection) were REMOVED before public launch (see SHIP-LOG, Package 004). What remains is read-only.
// Delete the ADMIN_TOKEN secret to switch all of it off.
import type { MetricsSummary } from "./storage";

export interface AdminEnv {
  ADMIN_TOKEN?: string;
  LINQ_API_KEY?: string;
  LINQ_WEBHOOK_SECRET?: string;
  AZURE_OPENAI_API_KEY?: string;
  AZURE_OPENAI_BASE_URL?: string;
  AZURE_OPENAI_DEPLOYMENT?: string;
  ID_SALT?: string;
  OWNER_PHONE?: string;
  MS_INGEST_KEY?: string;
  LINQ_PHONE_NUMBER?: string;
  PUBLIC_LAUNCH?: string;
  TELEMETRY_ENABLED?: string;
  MS_PROJECT_ID?: string;
  AGGREGATE: { getByName(name: string): { metrics(): Promise<MetricsSummary> } };
}

const notFound = () => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

/** Constant-time comparison of SHA-256 digests (no early exit, no length leak). */
export async function tokenMatches(presented: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(presented), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export async function isAdmin(request: Request, env: AdminEnv): Promise<boolean> {
  const t = env.ADMIN_TOKEN;
  if (!t || t.length < 32) return false;
  const h = request.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer (.+)$/);
  return m ? tokenMatches(m[1]!, t) : false;
}

export async function handleAdmin(request: Request, env: AdminEnv): Promise<Response> {
  if (!(await isAdmin(request, env))) return notFound();
  const path = new URL(request.url).pathname;

  if (path === "/admin/status" && request.method === "GET") {
    return json({
      configured: {
        LINQ_API_KEY: !!env.LINQ_API_KEY, LINQ_WEBHOOK_SECRET: !!env.LINQ_WEBHOOK_SECRET, AZURE_OPENAI_API_KEY: !!env.AZURE_OPENAI_API_KEY,
        ID_SALT: !!env.ID_SALT, OWNER_PHONE: !!env.OWNER_PHONE, MS_INGEST_KEY: !!env.MS_INGEST_KEY, ADMIN_TOKEN: true,
      },
      vars: {
        LINQ_PHONE_NUMBER: env.LINQ_PHONE_NUMBER ?? null, PUBLIC_LAUNCH: env.PUBLIC_LAUNCH ?? null, TELEMETRY_ENABLED: env.TELEMETRY_ENABLED ?? null,
        MS_PROJECT_ID: env.MS_PROJECT_ID ?? null, AZURE_OPENAI_DEPLOYMENT: env.AZURE_OPENAI_DEPLOYMENT ?? null,
        AZURE_HOST: env.AZURE_OPENAI_BASE_URL ? new URL(env.AZURE_OPENAI_BASE_URL).host : null,
      },
    });
  }

  if (path === "/admin/metrics" && request.method === "GET") {
    return json(await env.AGGREGATE.getByName("aggregate").metrics());
  }

  return notFound();
}
