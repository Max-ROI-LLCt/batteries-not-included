// Merry Shipmas "real user" ping. Sent from the server only; the raw sender never leaves the Worker.
//
// CONTRACT STATUS: endpoint, header name (X-MS-Ingest-Key), channel "linq" and the u_<24 hex> form are confirmed by the
// challenge text read through the authenticated MCP. The exact HMAC INPUT STRING and the project_id value are NOT stated
// there; they must come from the dashboard's "Connect your app" panel. Until the owner confirms them and sets
// TELEMETRY_ENABLED=1, nothing is sent. Intended input (CLAUDE.md): HMAC-SHA256(MS_INGEST_KEY, `${MS_PROJECT_ID}:linq:${sender}`).
import { parseCommand } from "../core";
import { normalizeHandle } from "../linq/events";

export const INGEST_URL = "https://app.merryshipmas.com/api/v1/public/users";

export interface TelemetryEnv {
  TELEMETRY_ENABLED?: string;
  MS_INGEST_KEY?: string;
  MS_PROJECT_ID?: string;
  /** Owner's own number: always excluded. */
  OWNER_PHONE?: string;
  /** Optional comma-separated extra test senders to exclude (secret). */
  TELEMETRY_EXCLUDE?: string;
  AGGREGATE?: { getByName(name: string): { markReported(h: string): Promise<boolean>; unmarkReported(h: string): Promise<void> } };
}

export async function personHash(ingestKey: string, projectId: string, sender: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(ingestKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${projectId}:linq:${sender}`)));
  return "u_" + [...sig].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

export function isExcluded(env: TelemetryEnv, sender: string): boolean {
  const s = normalizeHandle(sender);
  const list = [env.OWNER_PHONE ?? "", ...(env.TELEMETRY_EXCLUDE ?? "").split(",")].map((x) => normalizeHandle(x)).filter(Boolean);
  return list.includes(s);
}

export type ReportOutcome = "disabled" | "excluded" | "ineligible" | "duplicate" | "sent" | "failed";

/**
 * Report a person at most once, only if telemetry is enabled and the message is an eligible human inbound message.
 * Never throws, never logs the identifier, and the caller never waits on it for a reply.
 */
export async function reportIfEligible(env: TelemetryEnv, sender: string, text: string | null, fetchImpl: typeof fetch = fetch): Promise<ReportOutcome> {
  try {
    if (env.TELEMETRY_ENABLED !== "1" || !env.MS_INGEST_KEY || !env.MS_PROJECT_ID || !env.AGGREGATE) return "disabled";
    if (isExcluded(env, sender)) return "excluded";
    if (text !== null) {
      const t = parseCommand(text).type;
      if (t === "stop" || t === "delete") return "ineligible"; // never ping for opt-out/erasure
    }
    const hash = await personHash(env.MS_INGEST_KEY, env.MS_PROJECT_ID, normalizeHandle(sender));
    const agg = env.AGGREGATE.getByName("aggregate");
    if (!(await agg.markReported(hash))) return "duplicate";
    const res = await fetchImpl(INGEST_URL, {
      method: "POST",
      headers: { "content-type": "application/json", "x-ms-ingest-key": env.MS_INGEST_KEY },
      body: JSON.stringify({ project_id: env.MS_PROJECT_ID, channel: "linq", hashed_person_id: hash }),
      signal: AbortSignal.timeout(5000),
    });
    void res.body?.cancel();
    if (!res.ok) { await agg.unmarkReported(hash); console.log(JSON.stringify({ event: "telemetry", status: res.status })); return "failed"; }
    console.log(JSON.stringify({ event: "telemetry", status: res.status }));
    return "sent";
  } catch {
    console.log(JSON.stringify({ event: "telemetry", status: "error" }));
    return "failed";
  }
}
