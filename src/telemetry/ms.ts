// Merry Shipmas "real user" ping. Sent from the server only; the raw sender never leaves the Worker.
//
// CONTRACT (authoritative: the project's "Connect your app" dashboard snippet, supplied by the owner 2026-12-13):
//   POST https://app.merryshipmas.com/api/v1/public/users
//   headers  X-MS-Ingest-Key: <MS_INGEST_KEY>, Content-Type: application/json
//   body     { project_id: "batteries-not-included", channel: "linq", hashed_person_id }
//   hashed_person_id = "u_" + hex(HMAC-SHA256(key = MS_INGEST_KEY.trim(), msg = `${project_id}:linq:${sender.trim()}`)).slice(0, 24)
//   timeout 3000 ms, manual redirects, with every 3xx rejected; failures never block a reply; missing-key / HTTP / network warnings are emitted once per reason.
// Workers adaptation: crypto.subtle HMAC instead of node:crypto createHmac (equivalence is unit-tested against node's createHmac).
// `sender` is the webhook handle after normalizeHandle(): E.164 phone numbers pass through unchanged (identical to the raw
// handle); e-mail handles are lower-cased so one person always maps to one hash.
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
  AGGREGATE?: { getByName(name: string): { markReported(h:string,lease:string,project:string):Promise<boolean|"pending">; unmarkReported(h:string,lease:string,retry:boolean):Promise<void>; acknowledgeReported?(h:string,lease:string):Promise<boolean> } };
}

export async function personHash(ingestKey: string, projectId: string, sender: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(ingestKey.trim()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${projectId}:linq:${sender.trim()}`)));
  return "u_" + [...sig].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
}

const warned = new Set<string>();
/** One console warning per reason per isolate; never contains an identifier, a key or a response body. */
function warnOnce(reason: string): void {
  if (warned.has(reason)) return;
  warned.add(reason);
  console.warn(JSON.stringify({ event: "telemetry_warning", reason }));
}
export function resetTelemetryWarningsForTests(): void { warned.clear(); }

export function isExcluded(env: TelemetryEnv, sender: string): boolean {
  const s = normalizeHandle(sender);
  const list = [env.OWNER_PHONE ?? "", ...(env.TELEMETRY_EXCLUDE ?? "").split(",")].map((x) => normalizeHandle(x)).filter(Boolean);
  return list.includes(s);
}

export type ReportOutcome = "disabled" | "excluded" | "ineligible" | "duplicate" | "pending" | "sent" | "failed";

/** The ingest contract de-duplicates by stable project/channel/person identity.
 * Both initial delivery and reconciliation send exactly the same identity. */
export async function sendReport(project:string,key:string,hash:string,fetchImpl:typeof fetch){
  try{
    const res=await fetchImpl(INGEST_URL,{method:"POST",headers:{"content-type":"application/json","x-ms-ingest-key":key},
      body:JSON.stringify({project_id:project,channel:"linq",hashed_person_id:hash}),signal:AbortSignal.timeout(3000),redirect:"manual"});
    void res.body?.cancel().catch(()=>{});
    if(res.ok){console.log(JSON.stringify({event:"telemetry",status:res.status}));return "accepted";}
    warnOnce("http_"+res.status);
    return res.status===408 || res.status===429 || res.status>=500?"transient":"rejected";
  }catch{warnOnce("network");return "transient";}
}

/**
 * Report a person at most once, only if telemetry is enabled and the message is an eligible human inbound message.
 * Never throws, never logs the identifier, and the caller never waits on it for a reply.
 */
export async function reportIfEligible(env: TelemetryEnv, sender: string, text: string | null, fetchImpl: typeof fetch = fetch): Promise<ReportOutcome> {
  try {
    if (env.TELEMETRY_ENABLED !== "1" || !env.MS_PROJECT_ID || !env.AGGREGATE) return "disabled";
    const key = (env.MS_INGEST_KEY ?? "").trim();
    if (!key) { warnOnce("missing_key"); return "disabled"; }
    if (isExcluded(env, sender)) return "excluded";
    if (text !== null) {
      const t = parseCommand(text).type;
      if (t === "stop" || t === "delete") return "ineligible"; // never ping for opt-out/erasure
    }
    const hash = await personHash(key, env.MS_PROJECT_ID, normalizeHandle(sender));
    const agg = env.AGGREGATE.getByName("aggregate");
    const lease=crypto.randomUUID();
    const claim=await agg.markReported(hash,lease,env.MS_PROJECT_ID);
    if(claim==="pending")return "pending";
    if(!claim)return "duplicate";
    const result=await sendReport(env.MS_PROJECT_ID,key,hash,fetchImpl);
    if(result!=="accepted"){
      await agg.unmarkReported(hash,lease,result==="transient");
      return "failed";
    }
    if(agg.acknowledgeReported && !(await agg.acknowledgeReported(hash,lease)))return "failed";
    return "sent";
  } catch {
    warnOnce("network");
    return "failed";
  }
}
