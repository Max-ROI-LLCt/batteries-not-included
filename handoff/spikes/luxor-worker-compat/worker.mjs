import { LuxorSandbox } from "@luxorai/sandbox";
import { createConnectTransport } from "@connectrpc/connect-web";
const KEY = "lx_invalid_spike_key";
const BASE = "https://api.luxor.ai";
const auth = (next) => async (req) => { req.header.set("authorization", "Bearer " + KEY); return next(req); };
async function probe(fn) { try { const r = await fn(); return { ok: true, n: Array.isArray(r) ? r.length : typeof r }; } catch (e) { return { ok: false, name: e?.name, code: e?.code, msg: String(e?.message ?? e).slice(0, 200) }; } }
export default { async fetch(req) {
  const u = new URL(req.url);
  if (u.pathname === "/default") {
    const s = new LuxorSandbox({ authToken: KEY, baseUrl: BASE });
    return Response.json(await probe(() => s.list()));
  }
  if (u.pathname === "/web") {
    const transport = createConnectTransport({ baseUrl: BASE, interceptors: [auth], useBinaryFormat: true, fetch: (i, init) => fetch(i, { ...init, redirect: "manual" }) });
    const s = new LuxorSandbox({ authToken: KEY, baseUrl: BASE, transport });
    return Response.json(await probe(() => s.list()));
  }
  return new Response("spike");
} };
