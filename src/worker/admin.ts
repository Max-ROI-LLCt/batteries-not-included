// Owner/operator diagnostics. NEVER reveals credentials: responses carry configuration booleans and
// measurements only. Fail-closed and invisible: if ADMIN_TOKEN is unset, too short, or the bearer
// token does not match, every /admin/* path answers an ordinary 404. Not listed in llms.txt/robots.txt.
// Delete the ADMIN_TOKEN secret to switch all of it off (see handoff/LATEST.md).
import { parseExtraction } from "../core";
import { readBox, IMAGE_MIME } from "../azure/vision";
import { createLinqClient } from "../linq/sender";
import { lookupGift } from "../lookup/lookup";
import { normalizeHandle } from "../linq/events";
import { chatId } from "../linq/webhook";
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
  LINQ_PHONE_NUMBER?: string;
  PUBLIC_LAUNCH?: string;
  CHAT?: { getByName(name: string): { inspect(): Promise<unknown> } };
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

export async function handleAdmin(request: Request, env: AdminEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!(await isAdmin(request, env))) return notFound();
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/admin/status" && request.method === "GET") {
    return json({
      configured: {
        LINQ_API_KEY: !!env.LINQ_API_KEY, LINQ_WEBHOOK_SECRET: !!env.LINQ_WEBHOOK_SECRET, AZURE_OPENAI_API_KEY: !!env.AZURE_OPENAI_API_KEY,
        ID_SALT: !!env.ID_SALT, OWNER_PHONE: !!env.OWNER_PHONE, ADMIN_TOKEN: true,
      },
      vars: { LINQ_PHONE_NUMBER: env.LINQ_PHONE_NUMBER ?? null, PUBLIC_LAUNCH: env.PUBLIC_LAUNCH ?? null, AZURE_OPENAI_DEPLOYMENT: env.AZURE_OPENAI_DEPLOYMENT ?? null,
        AZURE_HOST: env.AZURE_OPENAI_BASE_URL ? new URL(env.AZURE_OPENAI_BASE_URL).host : null },
    });
  }

  if (path === "/admin/metrics" && request.method === "GET") {
    return json(await env.AGGREGATE.getByName("aggregate").metrics());
  }

  if (path === "/admin/chat/owner" && request.method === "GET") {
    // The owner's own test chat only: identity is derived server-side from OWNER_PHONE; no number is accepted or returned.
    if (!env.OWNER_PHONE || !env.ID_SALT || !env.CHAT) return json({ error: "unconfigured" }, 409);
    const id = await chatId(env.ID_SALT, normalizeHandle(env.OWNER_PHONE));
    return json(await env.CHAT.getByName(id).inspect());
  }

  if (path === "/admin/azure/models" && request.method === "GET") {
    if (!env.AZURE_OPENAI_API_KEY || !env.AZURE_OPENAI_BASE_URL) return json({ error: "azure_unconfigured" }, 409);
    const base = env.AZURE_OPENAI_BASE_URL.replace(/\/+$/, "");
    const root = base.replace(/\/openai\/v1$/, "");
    const get = async (u: string) => {
      try {
        const r = await fetchImpl(u, { headers: { "api-key": env.AZURE_OPENAI_API_KEY! } });
        const body = (await r.json().catch(() => null)) as { data?: Array<Record<string, unknown>>; error?: { message?: string } } | null;
        const ids = (body?.data ?? []).map((d) => String(d["id"] ?? d["model"] ?? "")).filter(Boolean);
        return { status: r.status, ids, models: (body?.data ?? []).map((d) => ({ id: d["id"], model: d["model"], status: d["status"], capabilities: d["capabilities"] })).slice(0, 80), err: r.ok ? undefined : String(body?.error?.message ?? "").slice(0, 160) };
      } catch { return { status: 0, ids: [], models: [], err: "network" }; }
    };
    const [v1, dep] = await Promise.all([get(`${base}/models`), get(`${root}/openai/deployments?api-version=2023-03-15-preview`)]);
    return json({ v1_models: v1, deployments: dep });
  }

  if (path === "/admin/azure/bench" && request.method === "POST") {
    if (!env.AZURE_OPENAI_API_KEY || !env.AZURE_OPENAI_BASE_URL) return json({ error: "azure_unconfigured" }, 409);
    const body = (await request.json().catch(() => null)) as { deployment?: string; mime?: string; b64?: string; effort?: string | null; timeoutMs?: number } | null;
    if (!body?.deployment || !body.b64 || !body.mime || !(IMAGE_MIME as readonly string[]).includes(body.mime)) return json({ error: "bad_request" }, 400);
    if (body.b64.length > 12_000_000) return json({ error: "too_large" }, 413);
    const bytes = Uint8Array.from(atob(body.b64), (c) => c.charCodeAt(0));
    const effort = (["minimal", "low", "medium", "high"] as const).find((e) => e === body.effort) ?? null;
    const r = await readBox(
      { baseUrl: env.AZURE_OPENAI_BASE_URL, apiKey: env.AZURE_OPENAI_API_KEY, deployment: body.deployment, timeoutMs: Math.min(60_000, body.timeoutMs ?? 30_000), reasoningEffort: effort, fetchImpl },
      bytes,
      body.mime,
    );
    if (!r.ok) return json({ ok: false, kind: r.kind, status: r.status, ms: r.ms, detail: r.detail });
    const checked = parseExtraction(r.extraction);
    return json({ ok: true, ms: r.ms, inputTokens: r.inputTokens, outputTokens: r.outputTokens, coreValid: checked.ok, coreError: checked.ok ? null : checked.error, extraction: r.extraction });
  }

  if (path === "/admin/lookup" && request.method === "POST") {
    if (!env.AZURE_OPENAI_API_KEY || !env.AZURE_OPENAI_BASE_URL || !env.AZURE_OPENAI_DEPLOYMENT) return json({ error: "azure_unconfigured" }, 409);
    const b = (await request.json().catch(() => null)) as { name?: string; identifier?: string | null; deployment?: string } | null;
    if (!b?.name || b.name.length > 80) return json({ error: "bad_request" }, 400);
    const r = await lookupGift({ baseUrl: env.AZURE_OPENAI_BASE_URL, apiKey: env.AZURE_OPENAI_API_KEY, deployment: b.deployment ?? env.AZURE_OPENAI_DEPLOYMENT, searchTimeoutMs: 20_000, fetchImpl }, { name: b.name, identifier: b.identifier ?? null });
    return json(r.ok ? { ok: true, ms: r.ms, why: r.why, finding: r.finding } : r);
  }

  if (path === "/admin/azure/probe-search" && request.method === "POST") {
    // Temporary feasibility probe: does this resource support a web-search tool on the Responses API?
    if (!env.AZURE_OPENAI_API_KEY || !env.AZURE_OPENAI_BASE_URL) return json({ error: "azure_unconfigured" }, 409);
    const b = (await request.json().catch(() => null)) as { deployment?: string; query?: string; tool?: string } | null;
    if (!b?.deployment || !b.query || b.query.length > 300) return json({ error: "bad_request" }, 400);
    const toolType = b.tool === "web_search" ? "web_search" : "web_search_preview";
    const t0 = Date.now();
    try {
      const res = await fetchImpl(`${env.AZURE_OPENAI_BASE_URL.replace(/\/+$/, "")}/responses`, {
        method: "POST",
        headers: { "content-type": "application/json", "api-key": env.AZURE_OPENAI_API_KEY },
        body: JSON.stringify({ model: b.deployment, store: false, max_output_tokens: 900, tools: [{ type: toolType }], input: b.query }),
        signal: AbortSignal.timeout(40_000),
      });
      const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const out = Array.isArray(raw?.["output"]) ? (raw!["output"] as Array<Record<string, unknown>>) : [];
      const cites: string[] = [];
      let text = "";
      for (const it of out) {
        for (const c of (Array.isArray(it["content"]) ? (it["content"] as Array<Record<string, unknown>>) : [])) {
          if (typeof c["text"] === "string") text += c["text"];
          for (const a of (Array.isArray(c["annotations"]) ? (c["annotations"] as Array<Record<string, unknown>>) : [])) if (typeof a["url"] === "string") cites.push(a["url"]);
        }
      }
      return json({ status: res.status, ms: Date.now() - t0, tool: toolType, itemTypes: out.map((o) => o["type"]), err: res.ok ? null : JSON.stringify(raw?.["error"] ?? {}).slice(0, 300), text: text.slice(0, 1200), cites: cites.slice(0, 8), usage: raw?.["usage"] ?? null });
    } catch (e) {
      return json({ status: 0, ms: Date.now() - t0, err: (e as Error).name });
    }
  }

  if (path === "/admin/linq/line" && request.method === "GET") {
    if (!env.LINQ_API_KEY) return json({ error: "linq_unconfigured" }, 409);
    const client = createLinqClient({ apiKey: env.LINQ_API_KEY });
    try {
      const [numbers, subs] = await Promise.all([client.phoneNumbers.list(), client.webhookSubscriptions.list()]);
      return json({ numbers, subscriptions: subs });
    } catch (e) {
      return json({ error: "linq_error", status: (e as { status?: number }).status ?? null, code: (e as { code?: number }).code ?? null }, 502);
    }
  }

  if (path === "/admin/linq/register" && request.method === "POST") {
    if (!env.LINQ_API_KEY) return json({ error: "linq_unconfigured" }, 409);
    const body = (await request.json().catch(() => null)) as { targetUrl?: string; phoneNumber?: string; events?: string[] } | null;
    if (!body?.targetUrl || !body.phoneNumber) return json({ error: "bad_request" }, 400);
    const client = createLinqClient({ apiKey: env.LINQ_API_KEY });
    try {
      const created = await client.webhookSubscriptions.create({
        target_url: body.targetUrl,
        subscribed_events: (body.events ?? ["message.received"]) as never,
        phone_numbers: [body.phoneNumber],
      });
      // The signing secret is returned ONCE to the authenticated operator, who pipes it straight into
      // `wrangler secret put` without displaying it. It is never logged or stored by the Worker.
      return json(created);
    } catch (e) {
      return json({ error: "linq_error", status: (e as { status?: number }).status ?? null, code: (e as { code?: number }).code ?? null }, 502);
    }
  }

  if (path === "/admin/linq/unregister" && request.method === "POST") {
    if (!env.LINQ_API_KEY) return json({ error: "linq_unconfigured" }, 409);
    const body = (await request.json().catch(() => null)) as { id?: string } | null;
    if (!body?.id) return json({ error: "bad_request" }, 400);
    try {
      await createLinqClient({ apiKey: env.LINQ_API_KEY }).webhookSubscriptions.delete(body.id);
      return json({ ok: true });
    } catch (e) {
      return json({ error: "linq_error", status: (e as { status?: number }).status ?? null }, 502);
    }
  }

  return notFound();
}
