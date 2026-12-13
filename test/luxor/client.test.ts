import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { luxorFetchClient, type ClosedInfo } from "../../src/luxor/client";
import { LuxorError } from "../../src/luxor/connect";
import { runCheck, type WorkerDocument } from "../../src/luxor/check";
import { fakeLuxor } from "./fake-luxor";

const FX = path.join(__dirname, "fixtures");
const doc = (file = "included.html", type = "text/html"): WorkerDocument => {
  const bytes = new Uint8Array(readFileSync(path.join(FX, file)));
  const url = "https://zeta.example/en-US/products/zeta-brain-rot-brian";
  return { url, finalUrl: url, contentType: type, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
};
const mk = (o: Parameters<typeof fakeLuxor>[0] = {}, extra: { closed?: ClosedInfo[] } = {}) => {
  const fake = fakeLuxor(o);
  const client = luxorFetchClient({ apiKey: "lx_test_key", fetch: fake.fetch, sleep: async () => undefined, onClosed: (i) => extra.closed?.push(i) });
  return { fake, client };
};

describe("fetch-based Luxor client (no SDK, no http2)", () => {
  it("runs a whole CHECK in transfer mode: create, write, exec, real parser, terminate, verify termination", async () => {
    const closed: ClosedInfo[] = [];
    const { fake, client } = mk({}, { closed });
    const r = await runCheck(client, doc(), { mode: "transfer" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.findings).toEqual([expect.objectContaining({ type: "AA", count: 3, included: "yes", confirmedByWorker: "text" })]);
    expect(r.provenance).toMatchObject({ sessionId: "sess-1", mode: "transfer", parser: "bni-doc-parser/1", engine: "html.parser" });
    expect(fake.st.terminated).toBe(true);
    expect(closed).toEqual([expect.objectContaining({ sessionId: "sess-1", requested: true, verified: "terminated" })]);
    const create = fake.calls.find((c) => c.url.endsWith("/CreateSession"))!;
    expect(create.body).toMatchObject({ allowInbound: false, allowOutbound: false, cpuCores: 1, memoryMb: 1024, waitReady: false });
    expect(JSON.stringify(create.body)).not.toMatch(/env|secret|token|key/i);
  });
  it("credentials never cross planes: API key only to the control host, session cert only to the data-plane host", async () => {
    const { fake, client } = mk();
    await runCheck(client, doc(), { mode: "transfer" });
    for (const c of fake.calls) {
      const control = new URL(c.url).hostname === "api.luxor.ai";
      expect(Boolean(c.headers["authorization"])).toBe(control);
      expect(Boolean(c.headers["x-tenki-session-cert"])).toBe(!control);
      expect(JSON.stringify(c.body)).not.toMatch(/lx_test_key|cert-abc/);
    }
  });
  it("a data-plane endpoint outside the allowed domain is refused, the session is terminated, and no cert is sent", async () => {
    const { fake, client } = mk({ dataPlaneEndpoint: "https://evil.example" });
    const r = await runCheck(client, doc(), { mode: "transfer" });
    expect(r).toEqual({ ok: false, reason: "sandbox_unavailable" });
    expect(fake.st.terminated).toBe(true);
    expect(fake.calls.some((c) => c.headers["x-tenki-session-cert"])).toBe(false);
    for (const bad of ["http://dp1.luxor.ai", "https://127.0.0.1", "https://dp1.luxor.ai:8443", "https://u:p@dp1.luxor.ai", "https://notluxor.ai"]) {
      const m = mk({ dataPlaneEndpoint: bad });
      expect((await runCheck(m.client, doc(), { mode: "transfer" })).ok).toBe(false);
      expect(m.fake.st.terminated).toBe(true);
    }
  });
  it("waits for a creating session via WaitSession and picks up the endpoint and credential", async () => {
    const { fake, client } = mk({ initialState: "SESSION_STATE_CREATING" });
    const r = await runCheck(client, doc(), { mode: "transfer" });
    expect(r.ok).toBe(true);
    expect(fake.st.waitCalls).toBeGreaterThan(0);
  });
  it("write retries only while the data plane warms up (503), then succeeds", async () => {
    const { fake, client } = mk({ writeFailures: 2 });
    expect((await runCheck(client, doc(), { mode: "transfer" })).ok).toBe(true);
    expect(fake.calls.filter((c) => c.url.endsWith("/WriteFile")).length).toBeGreaterThanOrEqual(3);
  });
  it("a stream error reduces to a short code (no service text), and the session is still terminated", async () => {
    const closed: ClosedInfo[] = [];
    const { fake, client } = mk({ runError: "internal" }, { closed });
    const r = await runCheck(client, doc(), { mode: "transfer" });
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toMatch(/lx_test_key|secret detail/);
    expect(fake.st.terminated).toBe(true);
    expect(closed[0]!.verified).toBe("terminated");
  });
  it("a command that times out in the VM is exit 124 and never a result", async () => {
    const { client } = mk({ runTimedOut: true });
    expect((await runCheck(client, doc(), { mode: "transfer" })).ok).toBe(false);
  });
  it("termination that cannot be confirmed is reported as not_terminated, not assumed", async () => {
    const closed: ClosedInfo[] = [];
    const { client } = mk({ neverTerminates: true }, { closed });
    await runCheck(client, doc(), { mode: "transfer" });
    expect(closed[0]).toMatchObject({ requested: true, verified: "not_terminated" });
  });
  it("a session still TERMINATING is reported as terminating, not as terminated", async () => {
    const closed: ClosedInfo[] = [];
    const { client } = mk({ stuckTerminating: true }, { closed });
    await runCheck(client, doc(), { mode: "transfer" });
    expect(closed[0]).toMatchObject({ requested: true, verified: "terminating" });
  });
  it("a bad key fails closed with only a code", async () => {
    const fake = fakeLuxor();
    const client = luxorFetchClient({ apiKey: "wrong", fetch: fake.fetch, sleep: async () => undefined });
    await expect(client.create({ name: "x", allowInbound: false, allowOutbound: false, maxDurationMs: 60000, cpuCores: 1, memoryMb: 1024 })).rejects.toMatchObject({ stage: "control_CreateSession", code: "unauthenticated", http: 401 });
    await client.create({ name: "x", allowInbound: false, allowOutbound: false, maxDurationMs: 60000, cpuCores: 1, memoryMb: 1024 }).catch((e: unknown) => { expect(e).toBeInstanceOf(LuxorError); expect(String((e as Error).message)).not.toMatch(/lx_test_key|secret/); });
  });
});
