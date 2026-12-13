import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { extractIdentifiers, performCheck, type CheckRecord } from "../../src/luxor/service";
import { fakeLuxor } from "./fake-luxor";

const page = (file: string) => readFileSync(path.join(__dirname, "fixtures", file), "utf8");
const URL_ = "https://zeta.example/en-US/products/zeta-brain-rot-brian";

/** One fetch that serves the maker's page and the fake Luxor service. */
function world(html: string | null, luxor: Parameters<typeof fakeLuxor>[0] = {}, apiKey = "lx_test_key") {
  const fake = fakeLuxor(luxor);
  const records: CheckRecord[] = [];
  const f = async (url: string, init?: RequestInit): Promise<Response> => {
    if (new URL(url).hostname === "zeta.example") return html === null ? new Response("no", { status: 404 }) : new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    return fake.fetch(url, init);
  };
  const run = () => performCheck(URL_, "zeta.example", { apiKey, fetch: f as never, sleep: async () => undefined, record: async (r) => { records.push(r); } });
  return { fake, records, run };
}

describe("performCheck (Worker-side CHECK, fake Luxor service, real parser)", () => {
  it("maker page -> sandbox -> verified findings, identifiers, provenance, termination confirmed, one monitoring record", async () => {
    const w = world(page("identified.html"));
    const o = await w.run();
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    expect(o.findings).toEqual([expect.objectContaining({ type: "AA", count: 3, included: "yes", quote: expect.stringContaining("Batteries 3 x AA required, included") })]);
    expect(o.identifiers).toEqual({ item: "90017", upc: "000000000017" });
    expect(o.provenance).toMatchObject({ sessionId: "sess-1", mode: "transfer", url: URL_ });
    expect(o.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(w.fake.st.terminated).toBe(true);
    expect(w.records).toEqual([expect.objectContaining({ ok: true, reason: "ok", mode: "transfer", findings: 1, rejected: 0, sessionId: "sess-1", terminated: "terminated", host: "zeta.example" })]);
    expect(JSON.stringify(w.records)).not.toMatch(/lx_test_key|cert-abc|Batteries 3/); // no key, no cert, no document text
    expect(w.records[0]!.docSha12).toBe(o.provenance.sha256.slice(0, 12));
  });
  it("a page with nothing the parser can verify is an ok outcome with no findings (the list stays as it was)", async () => {
    const o = await world(page("no-battery.html")).run();
    expect(o).toMatchObject({ ok: true, findings: [] });
  });
  it("a hostile page cannot inject a finding", async () => {
    const o = await world(page("injection.html")).run();
    expect(o).toMatchObject({ ok: true, findings: [] });
  });
  it("document not retrievable: explicit 'document' failure, no sandbox is ever created", async () => {
    const w = world(null);
    expect(await w.run()).toEqual({ ok: false, reason: "document" });
    expect(w.fake.calls).toHaveLength(0);
    expect(w.records[0]).toMatchObject({ ok: false, reason: "document", stage: "document:status", terminated: "none" });
  });
  it("bad Luxor key: 'unavailable' with a sanitized stage, nothing leaked", async () => {
    const w = world(page("included.html"), {}, "wrong_key");
    expect(await w.run()).toEqual({ ok: false, reason: "unavailable" });
    expect(w.records[0]).toMatchObject({ ok: false, stage: "control_CreateSession:unauthenticated" });
    expect(JSON.stringify(w.records)).not.toMatch(/wrong_key|lx_test_key|secret detail/);
  });
  it("a sandbox that fails mid-run is still terminated and reported", async () => {
    const w = world(page("included.html"), { runError: "internal" });
    expect((await w.run()).ok).toBe(false);
    expect(w.fake.st.terminated).toBe(true);
    expect(w.records[0]).toMatchObject({ ok: false, terminated: "terminated", sessionId: "sess-1" });
  });
});

describe("extractIdentifiers", () => {
  it("only labeled values; never guesses", () => {
    expect(extractIdentifiers("Item # 71172 UPC 193052098443")).toEqual({ item: "71172", upc: "193052098443" });
    expect(extractIdentifiers("Model No: ZW-1 ships in an item box")).toEqual({ item: "ZW-1" });
    expect(extractIdentifiers("one item in the box, 123456789012")).toEqual({});
    expect(extractIdentifiers("Item # ABCD")).toEqual({}); // no digit: not an identifier
  });
});
