// Operations monitoring: READ-ONLY. Every route is a GET that reads aggregates or asks Linq for configuration/state; nothing here
// can change a setting, send a message, spend a quota or reach user content. (The earlier build-time mutation, benchmark and
// owner-chat routes stay deleted.) Fail-closed and invisible: if OPS_TOKEN is unset, too short or does not match, every /ops/*
// path is an ordinary 404. Responses carry configuration booleans, public vars and aggregates only: never credentials, phone
// numbers, handles, ids, message text, gift names or evidence. Delete the OPS_TOKEN secret to switch all of it off.
import { postToExecutor } from "../luxor/remote";
import { createLinqClient } from "../linq/sender";
import { normalizeHandle } from "../linq/events";
import type { MetricsSummary } from "./storage";

export interface OpsAggregate {
  recentPhotos?(): Promise<unknown[]>;
  metrics(): Promise<MetricsSummary>;
  recentWebhooks(n?: number): Promise<Array<{ at: string; outcome: string; kind: string; etype: string; count: number }>>;
  reportedSummary(): Promise<{ count: number; at: string[] }>;
  recentChecks?(n?: number): Promise<Array<Record<string, unknown>>>;
}
export interface OpsEnv {
  OPS_TOKEN?: string;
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
  CONTACT_CARD_SHARE?: string;
  BOARD_ENABLED?: string;
  PROVIDER_NOTICE?: string;
  LUXOR_API_KEY?: string;
  CHECK_EXECUTOR_URL?: string;
  CHECK_EXEC_SECRET?: string;
  CHECK_AWS_KEY_ID?: string;
  CHECK_AWS_SECRET?: string;
  CHECK_MODE?: string;
  CHECK_DAILY_CAP?: string;
  CHECK_PER_CHAT_DAILY?: string;
  AGGREGATE: { getByName(name: string): OpsAggregate };
}

/** Host only: the executor URL is public config, but nothing beyond the host is ever echoed. */
function execHost(u: string | undefined): string | null { try { return u ? new URL(u).host : null; } catch { return "invalid"; } }

const notFound = () => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

async function digest(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}
async function shortHash(s: string): Promise<string> {
  return [...(await digest(s)).subarray(0, 3)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison of SHA-256 digests (no early exit, no length leak). */
export async function tokenMatches(presented: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(presented), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export async function isOps(request: Request, env: OpsEnv): Promise<boolean> {
  const t = env.OPS_TOKEN;
  if (!t || t.length < 32) return false;
  const m = (request.headers.get("authorization") ?? "").match(/^Bearer (.+)$/);
  return m ? tokenMatches(m[1]!, t) : false;
}

/** Linq error -> a status number only (never the body, which could echo identifiers). */
const failure = (e: unknown) => ({ error: typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : "network" });

export interface LinqReadDeps { client?: ReturnType<typeof createLinqClient> }

/** Everything below is a Linq GET. Output is structural: roles, counts, kinds, times. */
export async function linqReadOnlyState(env: OpsEnv, deps: LinqReadDeps = {}): Promise<unknown> {
  if (!env.LINQ_API_KEY || !env.LINQ_PHONE_NUMBER) return { error: "unconfigured" };
  const client = deps.client ?? createLinqClient({ apiKey: env.LINQ_API_KEY });
  const line = env.LINQ_PHONE_NUMBER;
  const out: Record<string, unknown> = {};

  try {
    const r = await client.phoneNumbers.list();
    out["line"] = r.phone_numbers.filter((n) => normalizeHandle(n.phone_number) === normalizeHandle(line)).map((n) => ({ status: n.line_status, count_on_account: r.phone_numbers.length }));
  } catch (e) { out["line"] = failure(e); }

  try {
    const r = await client.contactCard.retrieve({ phone_number: line });
    out["contact_card"] = r.contact_cards.map((c) => ({ for_our_line: normalizeHandle(c.phone_number) === normalizeHandle(line), first_name: c.first_name, last_name: c.last_name ?? null, is_active: c.is_active, image_host: c.image_url ? new URL(c.image_url).host : null }));
  } catch (e) { out["contact_card"] = typeof (e as { code?: unknown })?.code === "number" && (e as { code: number }).code === 2012 ? [] : failure(e); }

  try {
    const r = await client.webhookSubscriptions.list();
    out["subscriptions"] = r.subscriptions.map((s) => {
      let u: URL | null = null;
      try { u = new URL(s.target_url); } catch { /* keep null */ }
      return { active: s.is_active, ours: u?.host === "batteries.kinganlogic.com", target: u ? `${u.host}${u.pathname}` : null, events: s.subscribed_events, lines: s.phone_numbers?.length ?? 0 };
    });
  } catch (e) { out["subscriptions"] = failure(e); }

  try {
    const chats: unknown[] = [];
    let n = 0;
    for await (const chat of client.chats.listChats({ from: line, limit: 25 })) {
      if (++n > 25) break;
      const others = chat.handles.filter((h) => h.is_me !== true);
      const isOwner = !!env.OWNER_PHONE && others.some((h) => normalizeHandle(h.handle) === normalizeHandle(env.OWNER_PHONE!));
      const msgs: Array<Record<string, unknown>> = [];
      let m = 0;
      try {
        for await (const msg of client.chats.messages.list(chat.id, { limit: 40 })) {
          if (++m > 40) break;
          const parts = msg.parts ?? [];
          msgs.push({
            at: msg.created_at, from: msg.is_from_me ? "us" : "them",
            ...(isOwner ? {sentAt: msg.sent_at ?? null, deliveredAt: msg.delivered_at ?? null, readAt: msg.read_at ?? null} : {}),
            status: msg.delivery_status, service: msg.service ?? null,
            text_parts: parts.filter((p) => p.type === "text").length, media_parts: parts.filter((p) => p.type === "media").length,
          });
        }
      } catch (e) { msgs.push(failure(e)); }
      chats.push({
        ref: await shortHash(chat.id), role: isOwner ? "owner" : "outside", created: chat.created_at, service: others[0]?.service ?? null,
        inbound: msgs.filter((x) => x["from"] === "them").length, outbound: msgs.filter((x) => x["from"] === "us").length,
        inbound_media: msgs.filter((x) => x["from"] === "them").reduce((a, x) => a + Number(x["media_parts"] ?? 0), 0),
        messages: msgs.reverse(),
      });
    }
    out["chats"] = chats;
  } catch (e) { out["chats"] = failure(e); }
  return out;
}

export async function handleOps(request: Request, env: OpsEnv, deps: LinqReadDeps = {}): Promise<Response> {
  if (request.method !== "GET" || !(await isOps(request, env))) return notFound();
  const path = new URL(request.url).pathname;
  const agg = () => env.AGGREGATE.getByName("aggregate");

  if (path === "/ops/status") {
    return json({
      configured: {
        LINQ_API_KEY: !!env.LINQ_API_KEY, LINQ_WEBHOOK_SECRET: !!env.LINQ_WEBHOOK_SECRET, AZURE_OPENAI_API_KEY: !!env.AZURE_OPENAI_API_KEY,
        ID_SALT: !!env.ID_SALT, OWNER_PHONE: !!env.OWNER_PHONE, MS_INGEST_KEY: !!env.MS_INGEST_KEY, OPS_TOKEN: true, LUXOR_API_KEY: !!env.LUXOR_API_KEY, CHECK_EXEC_SECRET: !!env.CHECK_EXEC_SECRET, CHECK_AWS_KEY_ID: !!env.CHECK_AWS_KEY_ID, CHECK_AWS_SECRET: !!env.CHECK_AWS_SECRET,
      },
      vars: {
        PUBLIC_LAUNCH: env.PUBLIC_LAUNCH ?? null, TELEMETRY_ENABLED: env.TELEMETRY_ENABLED ?? null, MS_PROJECT_ID: env.MS_PROJECT_ID ?? null,
        CONTACT_CARD_SHARE: env.CONTACT_CARD_SHARE ?? null, BOARD_ENABLED: env.BOARD_ENABLED ?? null, PROVIDER_NOTICE: env.PROVIDER_NOTICE ?? null,
        CHECK_MODE: env.CHECK_MODE ?? null, CHECK_EXECUTOR_HOST: execHost(env.CHECK_EXECUTOR_URL), CHECK_DAILY_CAP: env.CHECK_DAILY_CAP ?? null, CHECK_PER_CHAT_DAILY: env.CHECK_PER_CHAT_DAILY ?? null,
        AZURE_OPENAI_DEPLOYMENT: env.AZURE_OPENAI_DEPLOYMENT ?? null,
        AZURE_HOST: env.AZURE_OPENAI_BASE_URL ? new URL(env.AZURE_OPENAI_BASE_URL).host : null,
      },
    });
  }
  if (path === "/ops/photos") return json({ stages: await agg().recentPhotos?.() ?? [] });
  if (path === "/ops/metrics") return json(await agg().metrics());
  if (path === "/ops/webhooks") return json({ note: "Every delivery that reached the Worker since this log began, newest last. Content-free.", webhooks: (await agg().recentWebhooks(500)).filter((w) => w.kind !== "board").slice(-100) });
  if (path === "/ops/board") return json({ note: "Christmas Eve Board access outcomes (what step a real tap reached), newest last. Content-free: no path, token, chat id, cookie or user agent. `etype` is the browser's Sec-Fetch-Site (none = opened from outside the browser, e.g. a messaging app; cross-site = from another website; same-origin = from the board itself). Repeated identical outcomes within a minute are merged into `count`.", board: (await agg().recentWebhooks(500)).filter((w) => w.kind === "board").slice(-60).map(({ at, outcome, etype, count }) => ({ at, outcome, sec_fetch_site: etype, count })) });
  if (path === "/ops/telemetry") {
    const r = await agg().reportedSummary();
    return json({ enabled: env.TELEMETRY_ENABLED === "1", project_id: env.MS_PROJECT_ID ?? null, linq_pings_sent: r.count, at: r.at, note: "Counts people we pinged the competition about (one per person, owner excluded). Web visits come from the browser script and are not counted here." });
  }
  if (path === "/ops/check-receipt") {
    const session = new URL(request.url).searchParams.get("session");
    if (!session || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(session)) return notFound();
    const records = await agg().recentChecks?.(30);
    if (!records?.some(row => row.sessionId === session && row.terminated === "terminated")) return notFound();
    const {CHECK_EXECUTOR_URL, CHECK_EXEC_SECRET, CHECK_AWS_KEY_ID, CHECK_AWS_SECRET} = env;
    if (!CHECK_EXECUTOR_URL || !CHECK_EXEC_SECRET || !CHECK_AWS_KEY_ID || !CHECK_AWS_SECRET) return json({error:"receipt_unavailable"},503);
    try {
      const receipt = await postToExecutor(JSON.stringify({v:3, kind:"session_receipt", session}), {
        url:CHECK_EXECUTOR_URL, secret:CHECK_EXEC_SECRET, timeoutMs:8000,
        aws:{accessKeyId:CHECK_AWS_KEY_ID, secretAccessKey:CHECK_AWS_SECRET},
      });
      return json(receipt);
    } catch { return json({error:"receipt_unavailable"},503); }
  }
  if (path === "/ops/checks") {
    const a = agg();
    const m = await a.metrics();
    return json({ mode: env.CHECK_MODE ?? null, executor: env.CHECK_EXECUTOR_URL ? "remote" : env.LUXOR_API_KEY ? "worker" : null, configured: env.CHECK_EXECUTOR_URL ? !!env.CHECK_EXEC_SECRET && (!/\.lambda-url\.[a-z0-9-]+\.on\.aws(\/|$)/.test(env.CHECK_EXECUTOR_URL) || (!!env.CHECK_AWS_KEY_ID && !!env.CHECK_AWS_SECRET)) : !!env.LUXOR_API_KEY, today: m.checkToday, dailyCap: Number(env.CHECK_DAILY_CAP ?? 20) || 20, note: "One content-free row per sandbox CHECK: outcome, failure stage, timings, Luxor session id, independently confirmed termination. No user, chat or gift data.", checks: a.recentChecks ? await a.recentChecks(30) : [] });
  }
  if (path === "/ops/linq") return json(await linqReadOnlyState(env, deps));
  return notFound();
}
