import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { performCheck, type CheckRecord } from "../../src/luxor/service";
import { luxorFetchClient } from "../../src/luxor/client";
import { handleExecute, _resetExecutorState } from "../../src/luxor-exec/core";
import { sign, toB64, verifySignature } from "../../src/luxor/protocol";
import { fakeLuxor } from "../luxor/fake-luxor";

const page = (f: string) => readFileSync(path.join(__dirname, "../luxor/fixtures", f), "utf8");
const URL_ = "https://zeta.example/en-US/products/zeta-brain-rot-brian";
const EXEC = "https://exec.example/run";
const SECRET = "exec-secret-for-tests-0123456789";

interface World { fake: ReturnType<typeof fakeLuxor>; records: CheckRecord[]; run(): ReturnType<typeof performCheck>; execCalls: Array<{ status: number; body: string }>; tamper: { response?: (b: string) => string } }
function world(html: string | null, o: { luxor?: Parameters<typeof fakeLuxor>[0]; workerSecret?: string; maxConcurrent?: number; now?: () => number } = {}): World {
  const fake = fakeLuxor(o.luxor ?? {});
  const records: CheckRecord[] = [];
  const execCalls: World["execCalls"] = [];
  const tamper: World["tamper"] = {};
  const client = luxorFetchClient({ apiKey: "lx_test_key", fetch: fake.fetch as never, sleep: async () => undefined });
  const f = async (url: string, init?: RequestInit): Promise<Response> => {
    const host = new URL(url).hostname;
    if (host === "zeta.example") return html === null ? new Response("no", { status: 404 }) : new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    if (host === "exec.example") {
      const h = new Headers(init?.headers);
      const r = await handleExecute({ method: String(init?.method), headers: { "x-bni-ts": h.get("x-bni-ts") ?? undefined, "x-bni-sig": h.get("x-bni-sig") ?? undefined }, body: String(init?.body) }, {
        secret: SECRET, client, verify: async () => (fake.st.terminated ? "terminated" : "not_terminated"), maxConcurrent: o.maxConcurrent ?? 2,
      });
      const body = tamper.response ? tamper.response(r.body) : r.body;
      execCalls.push({ status: r.status, body });
      return new Response(body, { status: r.status, headers: { "content-type": "application/json" } });
    }
    return fake.fetch(url, init);
  };
  const run = () => performCheck(URL_, "zeta.example", { executor: { url: EXEC, secret: o.workerSecret ?? SECRET }, fetch: f as never, sleep: async () => undefined, record: async (r) => { records.push(r); } });
  return { fake, records, run, execCalls, tamper };
}
beforeEach(() => _resetExecutorState());

describe("protocol signing", () => {
  it("verifies a fresh signature and rejects wrong secret, tampered body, stale or malformed values", async () => {
    const now = 1_800_000_000_000, ts = now / 1000, body = '{"v":1}';
    const sig = await sign(SECRET, ts, body);
    expect(await verifySignature(SECRET, String(ts), sig, body, now)).toBe(true);
    expect(await verifySignature("other", String(ts), sig, body, now)).toBe(false);
    expect(await verifySignature(SECRET, String(ts), sig, body + " ", now)).toBe(false);
    expect(await verifySignature(SECRET, String(ts), sig, body, now + 61_000)).toBe(false);
    expect(await verifySignature(SECRET, String(ts), "zz", body, now)).toBe(false);
    expect(await verifySignature(SECRET, undefined, sig, body, now)).toBe(false);
    expect(await verifySignature("", String(ts), sig, body, now)).toBe(false);
  });
});

describe("executor (Worker -> full-Node executor -> sandbox), fake Luxor with the real parser", () => {
  it("end to end: verified findings, identifiers, provenance, termination, one content-free record", async () => {
    const w = world(page("identified.html"));
    const o = await w.run();
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    expect(o.findings).toEqual([expect.objectContaining({ type: "AA", count: 3, included: "yes" })]);
    expect(o.identifiers).toEqual({ item: "90017", upc: "000000000017" });
    expect(o.provenance).toMatchObject({ sessionId: "sess-1", mode: "transfer", url: URL_ });
    expect(w.fake.st.terminated).toBe(true);
    expect(w.records).toEqual([expect.objectContaining({ ok: true, mode: "transfer", findings: 1, rejected: 0, sessionId: "sess-1", terminated: "terminated", host: "zeta.example" })]);
    expect(JSON.stringify([w.records, w.execCalls])).not.toMatch(/lx_test_key|cert-abc|exec-secret/);
  });
  it("wrong shared secret: 401 from the executor, no sandbox, explicit unavailable with a stage", async () => {
    const w = world(page("identified.html"), { workerSecret: "not-the-secret" });
    expect(await w.run()).toEqual({ ok: false, reason: "unavailable" });
    expect(w.fake.calls).toHaveLength(0);
    expect(w.records[0]).toMatchObject({ ok: false, stage: "remote:http_401", terminated: "none" });
  });
  it("a stale (replayed) request is refused before anything is parsed", async () => {
    const body = JSON.stringify({ v: 1 });
    const ts = Math.floor(Date.now() / 1000) - 120;
    const r = await handleExecute({ method: "POST", headers: { "x-bni-ts": String(ts), "x-bni-sig": await sign(SECRET, ts, body) }, body }, { secret: SECRET, client: { create: async () => { throw new Error("must not be called"); } }, verify: async () => "none" });
    expect(r.status).toBe(401);
  });
  it("a document whose bytes do not match its claimed SHA-256 never reaches a sandbox", async () => {
    const fake = fakeLuxor();
    const bytes = new TextEncoder().encode("<html>hello</html>");
    const body = JSON.stringify({ v: 1, url: URL_, finalUrl: URL_, contentType: "text/html", sha256: "0".repeat(64), bytes: toB64(bytes) });
    const ts = Math.floor(Date.now() / 1000);
    const r = await handleExecute({ method: "POST", headers: { "x-bni-ts": String(ts), "x-bni-sig": await sign(SECRET, ts, body) }, body }, { secret: SECRET, client: luxorFetchClient({ apiKey: "lx_test_key", fetch: fake.fetch as never, sleep: async () => undefined }), verify: async () => "none" });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.body)).toEqual({ error: "sha_mismatch" });
    expect(fake.calls).toHaveLength(0);
  });
  it("only the executor's own limits apply: concurrency beyond the cap gets 429 and starts nothing", async () => {
    const w = world(page("identified.html"), { maxConcurrent: 0 });
    expect(await w.run()).toEqual({ ok: false, reason: "unavailable" });
    expect(w.records[0]).toMatchObject({ stage: "remote:http_429" });
    expect(w.fake.calls).toHaveLength(0);
  });
  it("the Worker re-confirms: a fabricated finding from the executor is rejected, not applied", async () => {
    const w = world(page("identified.html"));
    w.tamper.response = (b) => { const j = JSON.parse(b); j.findings = [{ type: "AAA", count: 9, included: "yes", quote: "Requires 9 AAA batteries (not really on the page)" }, ...j.findings]; return JSON.stringify(j); };
    const o = await w.run();
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    expect(o.findings.map((f) => f.type)).toEqual(["AA"]);
    expect(o.rejected).toBe(1);
  });
  it("the Worker refuses a result about a different document than the one it sent", async () => {
    const w = world(page("identified.html"));
    w.tamper.response = (b) => { const j = JSON.parse(b); j.provenance.sha256 = "f".repeat(64); return JSON.stringify(j); };
    expect(await w.run()).toEqual({ ok: false, reason: "unavailable" });
    expect(w.records[0]).toMatchObject({ ok: false, stage: "exec:identity_mismatch" });
  });
  it("a sandbox that fails mid-run: explicit failure, session id and verified termination are recorded", async () => {
    const w = world(page("identified.html"), { luxor: { runError: "internal" } });
    expect(await w.run()).toEqual({ ok: false, reason: "unavailable" });
    expect(w.fake.st.terminated).toBe(true);
    expect(w.records[0]).toMatchObject({ ok: false, sessionId: "sess-1", terminated: "terminated" });
    expect(w.records[0]!.stage).toMatch(/^exec:/);
    expect(JSON.stringify(w.records)).not.toMatch(/secret detail|lx_test_key/);
  });
  it("Luxor refuses the key: unavailable, nothing leaked, no session", async () => {
    const fake = fakeLuxor();
    const client = luxorFetchClient({ apiKey: "wrong", fetch: fake.fetch as never, sleep: async () => undefined });
    const bytes = new TextEncoder().encode(page("identified.html"));
    const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((x) => x.toString(16).padStart(2, "0")).join("");
    const body = JSON.stringify({ v: 1, url: URL_, finalUrl: URL_, contentType: "text/html", sha256: sha, bytes: toB64(bytes) });
    const ts = Math.floor(Date.now() / 1000);
    const r = await handleExecute({ method: "POST", headers: { "x-bni-ts": String(ts), "x-bni-sig": await sign(SECRET, ts, body) }, body }, { secret: SECRET, client, verify: async () => "none" });
    const j = JSON.parse(r.body);
    expect(r.status).toBe(200);
    expect(j).toMatchObject({ ok: false, reason: "sandbox_unavailable", closed: { sessionId: null, verified: "none" } });
    expect(r.body).not.toMatch(/wrong|lx_test_key|secret detail/);
  });
  it("document not retrievable: the executor is never called", async () => {
    const w = world(null);
    expect(await w.run()).toEqual({ ok: false, reason: "document" });
    expect(w.execCalls).toHaveLength(0);
  });
});
