// AWS Lambda adapter (function URL, payload format 2.0). Secrets come from the function's environment, never from the request.
import { LuxorSandbox } from "@luxorai/sandbox";
import { luxorClient } from "../luxor/sdk";
import { handleExecute } from "./core";

declare const process: { env: Record<string, string | undefined> };

interface UrlEvent { requestContext?: { http?: { method?: string } }; headers?: Record<string, string>; body?: string; isBase64Encoded?: boolean }

let sdk: LuxorSandbox | null = null;
const getSdk = () => (sdk ??= new LuxorSandbox({ apiKey: process.env["LUXOR_API_KEY"] ?? "" }));

export async function handler(ev: UrlEvent): Promise<{ statusCode: number; headers: Record<string, string>; body: string }> {
  const secret = process.env["EXEC_SECRET"] ?? "";
  const key = process.env["LUXOR_API_KEY"] ?? "";
  if (!secret || !key) return { statusCode: 503, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: "not_configured" }) };
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(ev.headers ?? {})) headers[k.toLowerCase()] = v;
  const body = ev.isBase64Encoded ? new TextDecoder().decode(Uint8Array.from(atob(ev.body ?? ""), (c) => c.charCodeAt(0))) : (ev.body ?? "");
  const r = await handleExecute({ method: ev.requestContext?.http?.method ?? "POST", headers, body }, {
    secret,
    client: luxorClient(key),
    verify: async (id) => {
      for (let i = 0; i < 5; i++) {
        const s = await getSdk().get(id);
        const st = String(s.state);
        if (/TERMINATED|USER_SHUTDOWN/i.test(st)) return "terminated";
        if (/TERMINATING/i.test(st) && i === 4) return "terminating";
        await new Promise((res) => setTimeout(res, 400));
      }
      return "not_terminated";
    },
  });
  return { statusCode: r.status, headers: { "content-type": "application/json" }, body: r.body };
}
