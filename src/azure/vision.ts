import { EXTRACTION_SCHEMA, SYSTEM_PROMPT } from "./schema";

import { identitySchema, identityInstructions } from "../vision/identity";
const photoSchema = {...EXTRACTION_SCHEMA, required:[...EXTRACTION_SCHEMA.required,"visual_identity"],properties:{...EXTRACTION_SCHEMA.properties,visual_identity:identitySchema}};

export interface VisionConfig {
  /** e.g. https://<resource>.openai.azure.com/openai/v1 */
  baseUrl: string;
  apiKey: string;
  /** Azure deployment name (used as the Responses API `model`). */
  deployment: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
  reasoningEffort?: "minimal" | "low" | "medium" | "high" | null;
}

export type VisionResult =
  | { ok: true; extraction: unknown; ms: number; inputTokens: number | null; outputTokens: number | null }
  | { ok: false; kind: "timeout" | "http" | "network" | "bad_output"; status: number | null; retryable: boolean; retryAfterMs?: number; ms: number; detail: string };

export const IMAGE_MIME = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(s);
}

export function buildRequestBody(cfg: Pick<VisionConfig, "deployment" | "reasoningEffort">, image: Uint8Array, mime: string) {
  return {
    model: cfg.deployment,
    // Never let the provider keep the conversation or photo for later retrieval.
    store: false,
    max_output_tokens: 1800,
    ...(cfg.reasoningEffort ? { reasoning: { effort: cfg.reasoningEffort } } : {}),
    input: [
      { role: "system", content: SYSTEM_PROMPT+"\n"+identityInstructions },
      {
        role: "user",
        content: [
          { type: "input_text", text: "Identify this gift and extract only visible requirements. It may be a product photo, packaging or listing screenshot." },
          { type: "input_image", image_url: `data:${mime};base64,${toBase64(image)}`, detail: "high" },
        ],
      },
    ],
    text: { format: { type: "json_schema", name: "gift_box_extraction", strict: true, schema: photoSchema } },
  };
}

/** Pull the model's text out of a Responses API payload without trusting its shape. */
export function outputText(payload: unknown): string | null {
  const p = payload as { output_text?: unknown; output?: unknown } | null;
  if (p && typeof p.output_text === "string") return p.output_text;
  if (!p || !Array.isArray(p.output)) return null;
  for (const item of p.output as Array<{ type?: string; content?: Array<{ type?: string; text?: unknown }> }>) {
    if (item?.type !== "message" || !Array.isArray(item.content)) continue;
    for (const c of item.content) if (c?.type === "output_text" && typeof c.text === "string") return c.text;
  }
  return null;
}

export async function readBox(cfg: VisionConfig, image: Uint8Array, mime: string): Promise<VisionResult> {
  const f = cfg.fetchImpl ?? fetch;
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
  try {
    const res = await f(`${cfg.baseUrl.replace(/\/+$/, "")}/responses`, {
      method: "POST",
      headers: { "content-type": "application/json", "api-key": cfg.apiKey },
      body: JSON.stringify(buildRequestBody(cfg, image, mime)),
      signal: ctl.signal,
    });
    const ms = () => Date.now() - t0;
    if (!res.ok) {
      // Provider messages can contain input fragments. Keep only a fixed classification.
      let detail = "other";
      try {
        const j = await res.json() as { error?: { code?: string; innererror?: { code?: string } } };
        const code = [j.error?.code, j.error?.innererror?.code].join(" ").toLowerCase();
        if (/content_filter|contentfilter|policy/.test(code)) detail = "policy";
        else if (/image|media_type|file_format/.test(code)) detail = "image";
        else if (/rate.limit|too.?many/.test(code)) detail = "rate";
      } catch { /* the HTTP status remains available */ }
      const after = res.headers.get("retry-after");
      const delay = after && (/^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now());
      const retryAfterMs = typeof delay === "number" && Number.isFinite(delay) ? Math.max(0, delay) : undefined;
      return { ok: false, kind: "http", status: res.status, retryAfterMs, retryable: res.status === 408 || res.status === 429 || res.status >= 500, ms: ms(), detail };
    }
    let payload: { usage?: { input_tokens?: number; output_tokens?: number }; status?: string; incomplete_details?:{reason?:string}; output?:Array<{content?:Array<{type?:string}>}> };
    try { payload = await res.json() as typeof payload; }
    catch (err) {
      if (ctl.signal.aborted || !(err instanceof SyntaxError)) throw err;
      return { ok: false, kind: "bad_output", status: res.status, retryable: false, ms: ms(), detail: "invalid_json" };
    }
    if(payload.incomplete_details?.reason==="content_filter" || payload.output?.some(o=>o.content?.some(c=>c.type==="refusal")))
      return {ok:false,kind:"bad_output",status:res.status,retryable:false,ms:ms(),detail:"policy"};
    const text = outputText(payload);
    if (!text) return { ok: false, kind: "bad_output", status: res.status, retryable: false, ms: ms(), detail: `no output text (status ${payload.status ?? "?"})` };
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return { ok: false, kind: "bad_output", status: res.status, retryable: false, ms: ms(), detail: "output was not JSON" }; }
    return { ok: true, extraction: parsed, ms: ms(), inputTokens: payload.usage?.input_tokens ?? null, outputTokens: payload.usage?.output_tokens ?? null };
  } catch (e) {
    const aborted = (e as { name?: string })?.name === "AbortError";
    return { ok: false, kind: aborted ? "timeout" : "network", status: null, retryable: true, ms: Date.now() - t0, detail: aborted ? "timeout" : "network error" };
  } finally {
    clearTimeout(timer);
  }
}
