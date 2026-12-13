import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { runCheck, parseVmOutput, type SandboxClientLike, type SandboxSessionLike, type WorkerDocument } from "../../src/luxor/check";
import { PARSER_PY } from "../../src/luxor/parser-source";

// A local stand-in for a Luxor VM: it runs the REAL in-VM parser with a real python3, but it is not a Luxor sandbox and proves
// nothing about Luxor itself. PDF tests use a venv with the pinned pypdf when present (/tmp/pyv), otherwise they are skipped.
const FX = path.join(__dirname, "fixtures");
const PY_PDF = "/tmp/pyv/bin/python";

type Net = { reachable: boolean; servedBytes?: Uint8Array };
function fake(net: Net, log: string[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), "bni-luxor-"));
  const map = (p: string) => path.join(dir, p.replace(/^\/home\/tenki\/bni\/?/, ""));
  const closed = { n: 0 };
  const created: Array<Record<string, unknown>> = [];
  const session: SandboxSessionLike = {
    id: "sess_fake_1",
    async writeFile(p, data) { log.push(`write ${p}`); writeFileSync(map(p), data); },
    async exec(argv) {
      log.push(argv[0]!);
      if (argv[0] === "mkdir") return { exitCode: 0, stdout: "", stderr: "" };
      if (argv[0] === "python3" && argv[1] === "-m") return { exitCode: 0, stdout: "", stderr: "" }; // pip install: pretend it worked
      if (argv[0] === "curl") {
        if (!net.reachable) return { exitCode: 6, stdout: "", stderr: "Could not resolve host" };
        writeFileSync(map(argv[argv.indexOf("--output") + 1]!), net.servedBytes!);
        return { exitCode: 0, stdout: "", stderr: "" };
      }
      if (argv[0] === "python3") {
        const args = argv.slice(1).map((a) => (a.startsWith("/home/tenki/bni") ? map(a) : a));
        try {
          const out = execFileSync(existsSync(PY_PDF) ? PY_PDF : "python3", args.map((a, i) => (i === 3 ? "" : a)).filter((a) => a !== ""), { encoding: "utf8", timeout: 20_000 });
          return { exitCode: 0, stdout: out, stderr: "" };
        } catch (e) { return { exitCode: 1, stdout: "", stderr: String(e).slice(0, 200) }; }
      }
      return { exitCode: 127, stdout: "", stderr: "unknown" };
    },
    async close() { closed.n++; },
  };
  const client: SandboxClientLike = { async create(o) { created.push(o as unknown as Record<string, unknown>); return session; } };
  return { client, closed, created, log, dir };
}
const docOf = (file: string, contentType: string, url = "https://zeta.example/en-US/products/zeta-brain-rot-brian"): WorkerDocument => {
  const bytes = new Uint8Array(readFileSync(path.join(FX, file)));
  return { url, finalUrl: url, contentType, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
};

describe("the in-VM parser (real python3, deterministic, no model)", () => {
  const run = (file: string) => {
    const dir = mkdtempSync(path.join(tmpdir(), "bni-parse-"));
    writeFileSync(path.join(dir, "parse.py"), PARSER_PY);
    return JSON.parse(execFileSync(existsSync(PY_PDF) ? PY_PDF : "python3", ["-I", path.join(dir, "parse.py"), path.join(FX, file)], { encoding: "utf8" }));
  };
  it("finds exact type, count and inclusion with the verbatim sentence, ignoring scripts and styles", () => {
    const r = run("included.html");
    expect(r.findings.map((f: { type: string; count: number; included: string }) => [f.type, f.count, f.included])).toEqual([["AA", 3, "yes"]]);
    expect(r.findings[0].quote).toContain("Batteries 3 x AA required, included");
    expect(JSON.stringify(r.findings)).not.toMatch(/AAA|\b4 AA\b|\b9\b/); // hidden script/style text was not read
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("number words and 'not included' are understood; app setup is a signal", () => {
    const r = run("not-included.html");
    expect(r.findings.map((f: { type: string; count: number; included: string }) => [f.type, f.count, f.included])).toEqual([["AAA", 4, "no"]]);
    expect(r.signals.setup).toMatch(/Download the free app/);
  });
  it("a page that tries to instruct the parser yields nothing; D-rings and piece counts are not batteries", () => {
    expect(run("injection.html").findings).toEqual([]);
    expect(run("no-battery.html").findings).toEqual([]);
  });
  it.skipIf(!existsSync(PY_PDF))("reads a real PDF through pypdf", () => {
    const r = run("manual.pdf");
    expect(r.engine).toBe("pypdf");
    expect(r.findings.map((f: { type: string; count: number; included: string }) => [f.type, f.count, f.included])).toEqual([["AA", 2, "no"]]);
    expect(r.signals.charge).toBeNull(); // "not rechargeable" is not a charging task
  });
});

describe("runCheck: transfer mode (restricted network fallback)", () => {
  it("writes the genuine bytes into the VM, parses them there, confirms the quote in the Worker's own text, records provenance, closes the session", async () => {
    const f = fake({ reachable: false });
    const doc = docOf("included.html", "text/html");
    const r = await runCheck(f.client, doc, { mode: "transfer" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.findings).toEqual([expect.objectContaining({ type: "AA", count: 3, included: "yes", confirmedByWorker: "text" })]);
    expect(r.provenance).toMatchObject({ url: doc.url, sha256: doc.sha256, bytes: doc.bytes.length, mode: "transfer", directAttempt: "not_tried", parser: "bni-doc-parser/1", engine: "html.parser", sessionId: "sess_fake_1" });
    expect(f.closed.n).toBe(1);
    expect(f.created[0]).toMatchObject({ allowInbound: false, allowOutbound: false }); // HTML via transfer needs no network at all
    expect(f.log).not.toContain("curl");
  });
  it("no secrets or environment ever reach the VM", async () => {
    const f = fake({ reachable: false });
    await runCheck(f.client, docOf("included.html", "text/html"), { mode: "transfer" });
    expect(JSON.stringify(f.created)).not.toMatch(/env|key|token|secret/i);
  });
});

describe("runCheck: direct and auto modes", () => {
  it("direct download inside the VM with the same document hash: used as direct", async () => {
    const doc = docOf("included.html", "text/html");
    const f = fake({ reachable: true, servedBytes: doc.bytes });
    const r = await runCheck(f.client, doc, { mode: "direct" });
    expect(r.ok && r.provenance.mode).toBe("direct");
    expect(r.ok && r.provenance.directAttempt).toBe("ok");
    expect(f.log).toContain("curl");
    expect(f.log).not.toContain("write /home/tenki/bni/doc.bin");
    expect(f.created[0]).toMatchObject({ allowOutbound: true });
  });
  it("auto: a VM that cannot reach the site (free-credit network) falls back to transfer in the same session", async () => {
    const f = fake({ reachable: false });
    const r = await runCheck(f.client, docOf("included.html", "text/html"), { mode: "auto" });
    expect(r.ok && r.provenance).toMatchObject({ mode: "transfer", directAttempt: "failed:curl_6" });
    expect(f.created).toHaveLength(1);
    expect(f.closed.n).toBe(1);
  });
  it("auto: the VM got a DIFFERENT document (hash mismatch): its result is discarded and the genuine bytes are used", async () => {
    const doc = docOf("included.html", "text/html");
    const other = new Uint8Array(readFileSync(path.join(FX, "not-included.html")));
    const f = fake({ reachable: true, servedBytes: other });
    const r = await runCheck(f.client, doc, { mode: "auto" });
    expect(r.ok && r.provenance).toMatchObject({ mode: "transfer", directAttempt: "hash_mismatch" });
    expect(r.ok && r.findings.map((x) => [x.type, x.count])).toEqual([["AA", 3]]);
  });
  it("direct only: unreachable means an honest failure, never a guess", async () => {
    const f = fake({ reachable: false });
    expect(await runCheck(f.client, docOf("included.html", "text/html"), { mode: "direct" })).toEqual({ ok: false, reason: "sandbox_unavailable" });
    expect(f.closed.n).toBe(1);
  });
});

describe("runCheck: independent confirmation, bounds and cleanup", () => {
  it("a parser finding whose quote is not in the Worker's own text is rejected, not trusted", async () => {
    const doc = docOf("included.html", "text/html");
    const f = fake({ reachable: false });
    // Same bytes in the VM (hash matches) but the parser output is tampered to include a quote the document does not contain.
    const orig = f.client.create;
    f.client.create = async (o) => {
      const s = await orig(o);
      const exec = s.exec.bind(s);
      s.exec = async (argv, opts) => {
        const r = await exec(argv, opts);
        if (argv[0] === "python3" && argv[1] === "-I") {
          const j = JSON.parse(r.stdout);
          j.findings.push({ type: "D", count: 9, included: "yes", quote: "Includes nine D batteries for free" });
          return { ...r, stdout: JSON.stringify(j) };
        }
        return r;
      };
      return s;
    };
    const r = await runCheck(f.client, doc, { mode: "transfer" });
    expect(r.ok && r.rejected).toBe(1);
    expect(r.ok && r.findings.map((x) => x.type)).toEqual(["AA"]);
  });
  it("garbage or oversized parser output is rejected strictly", () => {
    expect(parseVmOutput("not json")).toBeNull();
    expect(parseVmOutput(JSON.stringify({ v: 1, parser: "other", sha256: "a".repeat(64), bytes: 1, kind: "html", engine: "x", findings: [] }))).toBeNull();
    expect(parseVmOutput(JSON.stringify({ v: 1, parser: "bni-doc-parser/1", sha256: "a".repeat(64), bytes: 1, kind: "html", engine: "x", findings: [{ type: "AA", count: 99, included: "yes", quote: "x".repeat(20) }] }))).toBeNull();
    expect(parseVmOutput("x".repeat(70_000))).toBeNull();
  });
  it("rejects non-https, private and unsupported documents before any VM exists", async () => {
    const f = fake({ reachable: false });
    expect(await runCheck(f.client, { ...docOf("included.html", "text/html"), url: "http://zeta.example/x", finalUrl: "http://zeta.example/x" })).toEqual({ ok: false, reason: "bad_url" });
    expect(await runCheck(f.client, { ...docOf("included.html", "text/html"), url: "https://169.254.169.254/x", finalUrl: "https://169.254.169.254/x" })).toEqual({ ok: false, reason: "bad_url" });
    expect(await runCheck(f.client, docOf("included.html", "image/png"))).toEqual({ ok: false, reason: "unsupported_document" });
    expect(f.created).toHaveLength(0);
  });
  it("a hung VM hits the deadline and the session is STILL closed", async () => {
    const closed = { n: 0 };
    const client: SandboxClientLike = { create: async () => ({ id: "s", writeFile: async () => undefined, exec: () => new Promise(() => undefined), close: async () => { closed.n++; } }) };
    const r = await runCheck(client, docOf("included.html", "text/html"), { mode: "transfer", deadlineMs: 150 });
    expect(r).toEqual({ ok: false, reason: "timeout" });
    expect(closed.n).toBe(1);
  });
  it("a failing create is reported honestly; a throwing close cannot break the result", async () => {
    expect(await runCheck({ create: async () => { throw new Error("no capacity"); } }, docOf("included.html", "text/html"))).toEqual({ ok: false, reason: "sandbox_unavailable" });
    const f = fake({ reachable: false });
    const s0 = await f.client.create({} as never);
    s0.close = async () => { throw new Error("close failed"); };
    const r = await runCheck({ create: async () => s0 }, docOf("included.html", "text/html"), { mode: "transfer" });
    expect(r.ok).toBe(true);
  });
  it.skipIf(!existsSync(PY_PDF))("PDF: parsed in the VM by pypdf, confirmed by document hash", async () => {
    const doc = docOf("manual.pdf", "application/pdf");
    const f = fake({ reachable: false });
    const r = await runCheck(f.client, doc, { mode: "auto" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.findings).toEqual([expect.objectContaining({ type: "AA", count: 2, included: "no", confirmedByWorker: "hash" })]);
    expect(r.provenance.engine).toBe("pypdf");
    expect(f.created[0]).toMatchObject({ allowOutbound: true }); // pip needs the registry; documented in the plan
  });
});

describe("sandbox egress is an allowlist, not the open internet", () => {
  it("direct mode allows only the manufacturer host; transfer of HTML allows nothing; PDF adds only the package index", async () => {
    const doc = docOf("included.html", "text/html");
    const d = fake({ reachable: true, servedBytes: doc.bytes });
    await runCheck(d.client, doc, { mode: "direct" });
    expect(d.created[0]!.allowDomains).toEqual(["zeta.example"]);
    const t = fake({ reachable: false });
    await runCheck(t.client, doc, { mode: "transfer" });
    expect(t.created[0]!.allowDomains).toBeUndefined();
    const pdf = docOf("manual.pdf", "application/pdf");
    const p = fake({ reachable: false });
    await runCheck(p.client, pdf, { mode: "transfer" });
    expect(p.created[0]!.allowDomains).toEqual(["pypi.org", "files.pythonhosted.org"]);
  });
});

describe("quote confirmation", () => {
  it("accepts a quote the parser cut mid-word at either end, but not one that is not in the document", async () => {
    const { containsQuote, quoteNamesType } = await import("../../src/luxor/check");
    const hay = " lights and sounds specifications item number 71172 batteries 3 x aa required included package size 26 x 19 5 cm weight ";
    expect(containsQuote(hay, "ghts, and sounds. Specifications Item number 71172 Batteries 3 x AA required, included Package size 26 x 19.5 c")).toBe(true);
    expect(containsQuote(hay, "Item number 71172 Batteries 4 x AA required, included")).toBe(false);
    expect(containsQuote(hay, "")).toBe(false);
  });
  it("the quote must name the battery type as a whole word", async () => {
    const { quoteNamesType } = await import("../../src/luxor/check");
    expect(quoteNamesType("Batteries 3 x AA required", "AA")).toBe(true);
    expect(quoteNamesType("Batteries 3 x AAA required", "AA")).toBe(false);
    expect(quoteNamesType("Uses 2 x LR44 cells", "LR44")).toBe(true);
    expect(quoteNamesType("anything", "A.*")).toBe(false);
  });
});
