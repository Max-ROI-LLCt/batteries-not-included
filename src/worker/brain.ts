import { discoverSources } from "../lookup/catalog";
// POST /api/brain — the public web test of the REAL readiness core, for judges and visitors without an iPhone.
// Isolated from real chats: nothing is persisted (state lives in the browser), no Linq call, no telemetry, and it
// can never send an SMS. Abuse controls: same-origin check, early size rejection, MIME + magic-byte check,
// per-IP and global DAILY budgets (durable), a concurrency cap, and hard timeouts.
import { readBounded } from "./body";
import { emptyState } from "../core";
import { readIntent } from "../azure/intent";
import { readBox, IMAGE_MIME, type VisionResult } from "../azure/vision";
import { sniffImage } from "../linq/media";
import { createStagedResearch } from "../lookup/staged";
import { cleanClientState, MAX_STATE_BYTES, publicClientState } from "../brain/state";
import { runBrainTurn, type BrainDeps } from "../brain/pipeline";

export const BRAIN_LIMITS = { bodyBytes: 4_500_000, imageBytes: 3_000_000, textChars: 500, concurrent: 6, totalMs: 28_000, visionMs: 9_000, lookupMs: 9_000, perIpPhotos: 6, perIpText: 80, globalPhotos: 150 } as const;

export interface BrainEnv {
  AZURE_OPENAI_API_KEY?: string;
  AZURE_OPENAI_BASE_URL?: string;
  AZURE_OPENAI_DEPLOYMENT?: string;
  ID_SALT?: string;
  BRAIN_DAILY_CAP?: string;
  LOOKUP_DAILY_CAP?: string;
  BRAIN_ENABLED?: string;
  AGGREGATE: { getByName(name: string): { consumeBudget(kind: string, cap: number): Promise<boolean> } };
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra } });

let inFlight = 0;

async function ipBucket(env: BrainEnv, request: Request): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.ID_SALT ?? "no-salt"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`ip:${ip}`)));
  return [...sig.subarray(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join(""); // a hash: the address itself is never stored or logged
}

export interface BrainRuntime {
  vision?: (bytes: Uint8Array, mime: string) => Promise<VisionResult>;
  lookup?: BrainDeps["lookup"];
}

export async function handleBrain(request: Request, env: BrainEnv, rt: BrainRuntime = {}): Promise<Response> {
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405, { allow: "POST" });
  const origin = new URL(request.url).origin;
  const sent = request.headers.get("origin");
  if (sent && sent !== origin) return json({ error: "forbidden_origin" }, 403);
  if (env.BRAIN_ENABLED === "0") return json({ error: "disabled" }, 503);
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) return json({ error: "json_required" }, 415);
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > BRAIN_LIMITS.bodyBytes) return json({ error: "too_large" }, 413);

  if (inFlight >= BRAIN_LIMITS.concurrent) return json({ error: "busy" }, 429, { "retry-after": "5" });
  inFlight++;
  try {
    const raw = await readBounded(request, BRAIN_LIMITS.bodyBytes);
    if (raw === null) return json({ error: "too_large" }, 413);
    let body: { text?: unknown; image?: { mime?: unknown; b64?: unknown }; state?: unknown } | null;
    try { body = JSON.parse(raw); } catch { return json({ error: "bad_json" }, 400); }
    if (!body || typeof body !== "object") return json({ error: "bad_request" }, 400);

    if (body.state !== undefined && JSON.stringify(body.state).length > MAX_STATE_BYTES) return json({ error: "state_too_large" }, 413);
    const state = cleanClientState(body.state, emptyState);
    if (!state) return json({ error: "bad_state" }, 400);

    const hasImage = body.image !== undefined && body.image !== null;
    const text = typeof body.text === "string" ? body.text.slice(0, BRAIN_LIMITS.textChars) : "";
    if (!hasImage && !text.trim()) return json({ error: "empty" }, 400);

    const agg = env.AGGREGATE.getByName("aggregate");
    const ip = await ipBucket(env, request);

    let image: { bytes: Uint8Array; mime: string } | undefined;
    if (hasImage) {
      const mime = body.image!.mime, b64 = body.image!.b64;
      if (typeof mime !== "string" || !(IMAGE_MIME as readonly string[]).includes(mime) || typeof b64 !== "string" || b64.length > BRAIN_LIMITS.imageBytes * 1.4) return json({ error: "bad_image" }, 400);
      let bytes: Uint8Array;
      try { bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); } catch { return json({ error: "bad_image" }, 400); }
      if (bytes.length > BRAIN_LIMITS.imageBytes || sniffImage(bytes) === null) return json({ error: "bad_image" }, 400);
      if (!env.AZURE_OPENAI_API_KEY || !env.AZURE_OPENAI_BASE_URL || !env.AZURE_OPENAI_DEPLOYMENT) return json({ error: "unavailable" }, 503);
      // Budgets are consumed only once the request is valid, per-IP first so one visitor can't drain the global cap.
      if (!(await agg.consumeBudget(`brain-photo-ip:${ip}`, BRAIN_LIMITS.perIpPhotos))) return json({ error: "daily_limit", scope: "you" }, 429, { "retry-after": "3600" });
      if (!(await agg.consumeBudget("brain-photo", Number(env.BRAIN_DAILY_CAP ?? BRAIN_LIMITS.globalPhotos) || BRAIN_LIMITS.globalPhotos))) return json({ error: "daily_limit", scope: "everyone" }, 429, { "retry-after": "3600" });
      image = { bytes, mime: sniffImage(bytes)! };
    } else if (!(await agg.consumeBudget(`brain-text-ip:${ip}`, BRAIN_LIMITS.perIpText))) {
      return json({ error: "daily_limit", scope: "you" }, 429, { "retry-after": "3600" });
    }

    const az = { baseUrl: env.AZURE_OPENAI_BASE_URL ?? "", apiKey: env.AZURE_OPENAI_API_KEY ?? "", deployment: env.AZURE_OPENAI_DEPLOYMENT ?? "" };
    const deps: BrainDeps = {
      vision: rt.vision ?? ((bytes, mime) => readBox({ ...az, timeoutMs: BRAIN_LIMITS.visionMs }, bytes, mime)),
      budget: async () => !!az.apiKey && await agg.consumeBudget(`brain-lookup-ip:${ip}`, BRAIN_LIMITS.perIpPhotos) && await agg.consumeBudget("lookup", Number(env.LOOKUP_DAILY_CAP ?? 150) || 150),
      intent: (text, gifts) => readIntent({ ...az, timeoutMs: 3500 }, text, gifts),
      discover: rt.lookup ? undefined : async q => {
        if (!(await agg.consumeBudget("brain-catalog-ip:"+ip, BRAIN_LIMITS.perIpPhotos)) ||
            !(await agg.consumeBudget("brain-catalog", 150))) return {stage:"catalog_limit"};
        return discoverSources(q);
      },
      lookup: rt.lookup ?? createStagedResearch({ ...az, searchTimeoutMs: BRAIN_LIMITS.lookupMs }),
      id: () => crypto.randomUUID().slice(0, 12),
    };
    const t0 = Date.now();
    const work = runBrainTurn(state, image ? { image } : { text }, deps);
    const result = await Promise.race([work, new Promise<null>((r) => setTimeout(() => r(null), BRAIN_LIMITS.totalMs))]);
    if (!result) return json({ error: "timeout" }, 504);
    return json({ replies: result.replies, state: publicClientState(result.state), ms: Date.now() - t0, lookup: result.lookup, timings: result.timings });
  } catch {
    console.error("brain: failed"); // no detail: it could contain user content
    return json({ error: "failed" }, 500);
  } finally {
    inFlight--;
  }
}
