// Luxor sandbox client for Cloudflare Workers: create / write file / exec / terminate over fetch (Connect JSON), no SDK, no http2.
// Wire shapes come from the published SDK's protobuf definitions (tenki.sandbox.v1, @luxorai/sandbox 1.12.0). They have been
// exercised against a local fake only; the first genuine proof is a deployed run (see handoff/LUXOR-SPONSOR-PROOF.md).
import { LuxorError, connectStream, connectUnary, fromBase64, toBase64, type FetchLike } from "./connect";
import type { ExecResultLike, SandboxClientLike, SandboxCreateOptions, SandboxSessionLike } from "./check";

const CONTROL = "tenki.sandbox.v1.SandboxService";
const DATA = "tenki.sandbox.v1.SandboxSessionDataPlaneService";
const OUTPUT_CAP = 64 * 1024;

export interface ClosedInfo {
  sessionId: string;
  /** TerminateSession accepted by the service. */
  requested: boolean;
  /** Independent re-read of the session after termination. */
  verified: "terminated" | "terminating" | "not_terminated" | "unknown";
  ms: number;
}

export interface LuxorClientOptions {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchLike;
  /** The session's data plane must live under one of these domain suffixes. Default: the API host's parent domain (luxor.ai). */
  dataPlaneSuffixes?: string[];
  readyBudgetMs?: number;
  /** Local test harness only (never set in production): accept an http://127.0.0.1 data plane. */
  allowLocalHttp?: boolean;
  onClosed?: (info: ClosedInfo) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const sleepDefault = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const stateOf = (s: unknown): string => String((s as { state?: unknown } | undefined)?.state ?? "").toUpperCase();
const isRunning = (s: unknown) => /(^|_)RUNNING$/.test(stateOf(s)) || stateOf(s) === "3";
const isTerminal = (s: unknown) => /TERMINAT|USER_SHUTDOWN/.test(stateOf(s)) || stateOf(s) === "5" || stateOf(s) === "6" || stateOf(s) === "9";
/** TERMINATED / USER_SHUTDOWN only; TERMINATING is reported separately because the VM is still going away. */
const isDone = (s: unknown) => /(^|_)TERMINATED$|USER_SHUTDOWN/.test(stateOf(s)) || stateOf(s) === "6" || stateOf(s) === "9";

export function luxorFetchClient(o: LuxorClientOptions): SandboxClientLike {
  const f: FetchLike = o.fetch ?? ((u, i) => fetch(u, i));
  const sleep = o.sleep ?? sleepDefault;
  const now = o.now ?? Date.now;
  const baseUrl = (o.baseUrl ?? "https://api.luxor.ai").replace(/\/+$/, "");
  const baseHost = new URL(baseUrl).hostname;
  const suffixes = o.dataPlaneSuffixes ?? [baseHost.split(".").slice(-2).join(".")];
  const auth = { authorization: `Bearer ${o.apiKey.trim()}` };
  const control = (m: string, body: unknown, timeoutMs: number) => connectUnary(f, `${baseUrl}/${CONTROL}/${m}`, auth, body, timeoutMs, `control_${m}`);

  const dataHostOk = (endpoint: string): URL | null => {
    try {
      const u = new URL(endpoint);
      if (o.allowLocalHttp === true && u.hostname === "127.0.0.1") return u;
      if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
      if (/^[\d.]+$/.test(u.hostname) || u.hostname.includes(":")) return null;
      return suffixes.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`)) ? u : null;
    } catch { return null; }
  };

  async function terminate(sessionId: string): Promise<ClosedInfo> {
    const t0 = now();
    let requested = false;
    for (let i = 0; i < 2 && !requested; i++) {
      try { await control("TerminateSession", { sessionId }, 6000); requested = true; } catch { await sleep(300); }
    }
    let verified: ClosedInfo["verified"] = "unknown";
    for (let i = 0; i < 6; i++) {
      try {
        const r = await control("GetSession", { sessionId }, 3000);
        verified = isDone(r["session"]) ? "terminated" : isTerminal(r["session"]) ? "terminating" : "not_terminated";
        if (verified === "terminated") break;
      } catch (e) {
        if (e instanceof LuxorError && (e.code === "not_found")) { verified = "terminated"; break; }
      }
      await sleep(400);
    }
    const info = { sessionId, requested, verified, ms: now() - t0 };
    try { o.onClosed?.(info); } catch { /* monitoring never affects cleanup */ }
    return info;
  }

  return {
    async create(opts: SandboxCreateOptions): Promise<SandboxSessionLike> {
      const created = await control("CreateSession", {
        ownerType: "SERVICE", ownerId: "self", name: opts.name, allowInbound: false, allowOutbound: opts.allowOutbound,
        ...(opts.allowDomains && opts.allowDomains.length > 0 ? { egress: { allowDomains: opts.allowDomains } } : {}),
        cpuCores: opts.cpuCores, memoryMb: opts.memoryMb, diskSizeGb: 5, maxDuration: `${Math.ceil(opts.maxDurationMs / 1000)}s`, waitReady: false,
      }, 20_000);
      const session0 = created["session"] as { id?: unknown } | undefined;
      const id = typeof session0?.id === "string" ? session0.id : "";
      if (!id) throw new LuxorError("control_CreateSession", "no_session");
      let endpoint = typeof created["dataPlaneEndpoint"] === "string" ? created["dataPlaneEndpoint"] : "";
      let credential = (created["credential"] as { credential?: unknown } | undefined)?.credential;
      let state: unknown = created["session"];
      try {
        // From here the VM exists: any failure must terminate it before surfacing.
        const deadline = now() + (o.readyBudgetMs ?? 20_000);
        while (!(isRunning(state) && endpoint && typeof credential === "string" && credential)) {
          if (isTerminal(state)) throw new LuxorError("ready", "terminated");
          if (now() >= deadline) throw new LuxorError("ready", "timeout");
          try {
            await connectStream(f, `${baseUrl}/${CONTROL}/WaitSession`, auth, [{ sessionId: id }], Math.max(1000, deadline - now()), "control_WaitSession", (m) => {
              if (m["session"]) state = m["session"];
              if (typeof m["dataPlaneEndpoint"] === "string" && m["dataPlaneEndpoint"]) endpoint = m["dataPlaneEndpoint"];
              const c = (m["credential"] as { credential?: unknown } | undefined)?.credential;
              if (typeof c === "string" && c) credential = c;
            });
          } catch {
            const r = await control("GetSession", { sessionId: id }, 3000).catch(() => null);
            if (r?.["session"]) state = r["session"];
            await sleep(400);
          }
        }
        const dp = dataHostOk(endpoint);
        if (!dp) throw new LuxorError("ready", "bad_data_plane_host");
        const cert = String(credential);
        const dpBase = dp.origin;
        const dpHeaders = { "x-tenki-session-cert": cert };

        // Data-plane calls can fail briefly while the route warms up: retry only establishment-type failures, inside a bound.
        const warming = (e: unknown) => e instanceof LuxorError && (e.http === 404 || e.http === 502 || e.http === 503 || e.code === "unavailable" || e.code === "not_found" || e.code === "network");
        async function withWarmup<T>(fn: () => Promise<T>): Promise<T> {
          const until = now() + 10_000;
          for (;;) {
            try { return await fn(); } catch (e) { if (!warming(e) || now() >= until) throw e; await sleep(400); }
          }
        }

        const session: SandboxSessionLike = {
          id,
          async writeFile(path, data) {
            const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
            await withWarmup(() => connectUnary(f, `${dpBase}/${DATA}/WriteFile`, dpHeaders, { request: { sessionId: id, path, content: toBase64(bytes), user: "" } }, 20_000, "data_WriteFile"));
          },
          async exec(argv, eo): Promise<ExecResultLike> {
            const out: Uint8Array[] = [];
            const err: Uint8Array[] = [];
            let outBytes = 0, errBytes = 0;
            let exit: { exitCode: number; timedOut: boolean } | null = null;
            const run = () => connectStream(f, `${dpBase}/${DATA}/Run`, dpHeaders,
              [{ frame: { start: { sessionId: id, cmd: argv, cwd: "", env: {}, streamStdin: true, privileged: false, user: "", withSecrets: false, timeoutMs: eo.timeoutMs } } }, { frame: { stdinClose: true } }],
              eo.timeoutMs + 5000, "data_Run", (m) => {
                const fr = m["frame"] as Record<string, unknown> | undefined;
                if (!fr) return;
                if (typeof fr["stdout"] === "string" && outBytes < OUTPUT_CAP) { const b = fromBase64(fr["stdout"]); out.push(b); outBytes += b.length; }
                if (typeof fr["stderr"] === "string" && errBytes < OUTPUT_CAP) { const b = fromBase64(fr["stderr"]); err.push(b); errBytes += b.length; }
                const ex = fr["exit"] as { exitCode?: unknown; timedOut?: unknown } | undefined;
                if (ex) exit = { exitCode: Number(ex.exitCode ?? 0), timedOut: ex.timedOut === true };
              });
            // Only an attempt that produced nothing yet may be retried (a started command is never run twice).
            const until = now() + 10_000;
            for (;;) {
              try { await run(); break; } catch (e) {
                if (!warming(e) || out.length + err.length > 0 || exit || now() >= until) throw e;
                await sleep(400);
              }
            }
            if (!exit) throw new LuxorError("data_Run", "no_exit");
            const x: { exitCode: number; timedOut: boolean } = exit;
            const cat = (parts: Uint8Array[]) => { const b = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let p = 0; for (const c of parts) { b.set(c, p); p += c.length; } return new TextDecoder("utf-8", { fatal: false, ignoreBOM: true }).decode(b).slice(0, OUTPUT_CAP); };
            return { exitCode: x.timedOut ? 124 : x.exitCode, stdout: cat(out), stderr: cat(err).slice(0, 500) };
          },
          close: async () => { await terminate(id); },
        };
        return session;
      } catch (e) {
        await terminate(id);
        throw e;
      }
    },
  };
}
