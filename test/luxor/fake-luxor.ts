// A local stand-in for the Luxor service: Connect-JSON over a fake fetch. It validates the shapes our client sends and runs the REAL
// in-VM parser with real python3. It proves our client and orchestration, NOT Luxor's behavior.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const PY = existsSync("/tmp/pyv/bin/python") ? "/tmp/pyv/bin/python" : "python3";
const enc = new TextEncoder();
const env = (flags: number, obj: unknown) => { const p = enc.encode(JSON.stringify(obj)); const o = new Uint8Array(5 + p.length); o[0] = flags; new DataView(o.buffer).setUint32(1, p.length, false); o.set(p, 5); return o; };
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

export interface FakeOptions {
  initialState?: string;           // state returned by CreateSession
  dataPlaneEndpoint?: string;
  writeFailures?: number;          // number of 503s before WriteFile succeeds
  runError?: string;               // Connect end-stream error code for Run
  neverTerminates?: boolean;       // GetSession keeps reporting RUNNING after TerminateSession
  stuckTerminating?: boolean;      // GetSession reports TERMINATING forever
  runTimedOut?: boolean;
}
export interface Call { url: string; headers: Record<string, string>; body: unknown }

export function fakeLuxor(o: FakeOptions = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "bni-fake-luxor-"));
  const calls: Call[] = [];
  const st = { terminated: false, state: o.initialState ?? "SESSION_STATE_RUNNING", writeFails: o.writeFailures ?? 0, waitCalls: 0 };
  const map = (p: string) => path.join(dir, p.replace(/^\/home\/tenki\/bni\/?/, ""));
  const json = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) headers[k.toLowerCase()] = v;
    const isStream = (headers["content-type"] ?? "").startsWith("application/connect+json");
    let body: unknown = null;
    if (isStream) {
      const raw = init!.body as Uint8Array; const frames: unknown[] = []; let p = 0;
      while (p < raw.length) { const len = new DataView(raw.buffer, raw.byteOffset + p + 1).getUint32(0, false); frames.push(JSON.parse(Buffer.from(raw.subarray(p + 5, p + 5 + len)).toString("utf8"))); p += 5 + len; }
      body = frames;
    } else body = JSON.parse(String(init!.body));
    calls.push({ url, headers, body });
    const u = new URL(url);
    const method = u.pathname.split("/").pop()!;
    const control = u.hostname === "api.luxor.ai";
    if (init?.redirect !== "manual") return json({ code: "bad_request" }, 400);
    if (control) {
      if (headers["authorization"] !== "Bearer lx_test_key") return json({ code: "unauthenticated", message: "secret detail lx_test_key" }, 401);
      if (method === "CreateSession") return json({ session: { id: "sess-1", state: st.state }, dataPlaneEndpoint: o.initialState && !/RUNNING/.test(o.initialState) ? "" : (o.dataPlaneEndpoint ?? "https://dp1.luxor.ai"), credential: o.initialState && !/RUNNING/.test(o.initialState) ? undefined : { credential: "cert-abc" }, routeStatus: "DATA_PLANE_ROUTE_STATUS_VERIFIED" });
      if (method === "GetSession") return json({ session: { id: "sess-1", state: st.terminated && o.stuckTerminating ? "SESSION_STATE_TERMINATING" : st.terminated && !o.neverTerminates ? "SESSION_STATE_TERMINATED" : st.state } });
      if (method === "TerminateSession") { st.terminated = true; return json({}); }
      if (method === "WaitSession") {
        st.waitCalls++; st.state = "SESSION_STATE_RUNNING";
        const out = new Uint8Array([...env(0, { session: { id: "sess-1", state: "SESSION_STATE_RUNNING" }, dataPlaneEndpoint: o.dataPlaneEndpoint ?? "https://dp1.luxor.ai", credential: { credential: "cert-abc" } }), ...env(2, {})]);
        return new Response(out, { status: 200, headers: { "content-type": "application/connect+json" } });
      }
      return json({ code: "unimplemented" }, 404);
    }
    // data plane
    if (headers["x-tenki-session-cert"] !== "cert-abc" || headers["authorization"]) return json({ code: "unauthenticated" }, 401);
    if (method === "WriteFile") {
      if (st.writeFails > 0) { st.writeFails--; return json({ code: "unavailable" }, 503); }
      const r = (body as { request: { sessionId: string; path: string; content: string } }).request;
      if (r.sessionId !== "sess-1") return json({ code: "permission_denied" }, 403);
      writeFileSync(map(r.path), Buffer.from(r.content, "base64"));
      return json({});
    }
    if (method === "Run") {
      const frames = body as Array<{ frame: { start?: { cmd: string[]; sessionId: string; timeoutMs: number }; stdinClose?: boolean } }>;
      const start = frames[0]!.frame.start!;
      if (!frames[1]?.frame.stdinClose) return json({ code: "invalid_argument" }, 400);
      if (o.runError) return new Response(env(2, { error: { code: o.runError, message: "secret detail lx_test_key" } }), { status: 200, headers: { "content-type": "application/connect+json" } });
      const [cmd, ...args] = start.cmd;
      let stdout = "", stderr = "", exitCode = 0;
      if (o.runTimedOut) { exitCode = -1; }
      else if (cmd === "mkdir") { /* ok */ }
      else if (cmd === "python3" && args[0] === "-m") { /* pip: pretend installed */ }
      else if (cmd === "python3") {
        try { stdout = execFileSync(PY, args.map((a) => (a.startsWith("/home/tenki/bni") ? map(a) : a)), { encoding: "utf8", timeout: 20_000 }); }
        catch (e) { exitCode = 1; stderr = String(e).slice(0, 100); }
      } else { exitCode = 127; }
      const out = [env(0, { frame: { started: {} } })];
      if (stdout) out.push(env(0, { frame: { stdout: b64(stdout) } }));
      if (stderr) out.push(env(0, { frame: { stderr: b64(stderr) } }));
      out.push(env(0, { frame: { exit: { exitCode, timedOut: o.runTimedOut === true } } }), env(2, {}));
      const all = new Uint8Array(out.reduce((n, p) => n + p.length, 0)); let p = 0; for (const c of out) { all.set(c, p); p += c.length; }
      return new Response(all, { status: 200, headers: { "content-type": "application/connect+json" } });
    }
    return json({ code: "unimplemented" }, 404);
  };
  return { fetch: fetchImpl, calls, st };
}
