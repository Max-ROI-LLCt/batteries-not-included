// AWS Lambda adapter (function URL, payload format 2.0). Secrets come from the function's environment, never from the request.
import { LuxorSandbox } from "@luxorai/sandbox";
import { luxorClient } from "../luxor/sdk";
import { handleExecute } from "./core";

declare const process: { env: Record<string, string | undefined> };

interface UrlEvent { requestContext?: { http?: { method?: string } }; headers?: Record<string, string>; body?: string; isBase64Encoded?: boolean }

const loadedAt = Date.now();
let invocations = 0;

export async function handler(ev: UrlEvent): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
  const secret = process.env["EXEC_SECRET"] ?? "";
  const key = process.env["LUXOR_API_KEY"] ?? "";
  if (!secret || !key) return { statusCode: 503, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: "not_configured" }) };
  const coldStart = invocations++ === 0;
  const t0 = Date.now();
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(ev.headers ?? {})) headers[k.toLowerCase()] = v;
  const body = ev.isBase64Encoded ? new TextDecoder().decode(Uint8Array.from(atob(ev.body ?? ""), (c) => c.charCodeAt(0))) : (ev.body ?? "");
  // One SDK instance per invocation, closed afterwards: no connection is ever reused across a Lambda freeze.
  const sdk = new LuxorSandbox({ apiKey: key });
  try {
    const r = await handleExecute({ method: ev.requestContext?.http?.method ?? "POST", headers, body }, {
      secret,
      client: luxorClient(key, undefined, sdk),
      verify: async (id) => {
        for (let i = 0; i < 5; i++) {
          const s = await sdk.get(id);
          const st = String(s.state);
          if (/TERMINATED|USER_SHUTDOWN/i.test(st)) return "terminated";
          if (/TERMINATING/i.test(st) && i === 4) return "terminating";
          await new Promise((res) => setTimeout(res, 400));
        }
        return "not_terminated";
      },
      // One content-free line per run (no document, URL, user or key): where the time went.
      onDone: (i) => console.log(JSON.stringify({ event: "exec", ok: i.ok, sessionId: i.sessionId, terminated: i.verified, coldStart, initMs: coldStart ? t0 - loadedAt : 0, ...i.timings })),
    });
    return { statusCode: r.status, headers: { "content-type": "application/json" }, body: r.body };
  } finally {
    const tc = Date.now();
    try { sdk.close(); } catch { /* shutdown is best effort */ }
    console.log(JSON.stringify({ event: "exec_shutdown", shutdownMs: Date.now() - tc, handlerMs: Date.now() - t0 }));
  }
}
