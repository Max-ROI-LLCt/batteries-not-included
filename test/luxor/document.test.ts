import { describe, expect, it } from "vitest";
import { fetchDocument, type PageLimits } from "../../src/lookup/page";

const limits: PageLimits & { maxBytes: number } = { maxBytes: 5000, timeoutMs: 400, maxRedirects: 3 };
const resp = (body: BodyInit | null, type = "application/pdf", status = 200, h: Record<string, string> = {}) => async () => new Response(body, { status, headers: { "content-type": type, ...h } });

describe("fetchDocument (genuine manufacturer document bytes for the transfer path)", () => {
  it("returns the bytes, final URL and a SHA-256 of exactly those bytes", async () => {
    const r = await fetchDocument("https://zeta.example/manual.pdf", limits, resp("%PDF-1.4 hello"));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.contentType).toBe("application/pdf");
    expect(r.finalUrl).toBe("https://zeta.example/manual.pdf");
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    const again = await fetchDocument("https://zeta.example/manual.pdf", limits, resp("%PDF-1.4 hello"));
    expect(again.ok && again.sha256).toBe(r.sha256);
    const other = await fetchDocument("https://zeta.example/manual.pdf", limits, resp("%PDF-1.4 hellp"));
    expect(other.ok && other.sha256).not.toBe(r.sha256);
  });
  it("applies the SSRF rules: no IPs, http, internal names, or redirects to them", async () => {
    let n = 0;
    const never = async () => { n++; return new Response("x"); };
    for (const u of ["http://zeta.example/a.pdf", "https://169.254.169.254/a.pdf", "https://localhost/a.pdf", "https://x.internal/a.pdf", "https://zeta.example:8443/a.pdf", "ftp://zeta.example/a"]) {
      expect(await fetchDocument(u, limits, never as typeof fetch)).toEqual({ ok: false, reason: "url" });
    }
    expect(n).toBe(0);
    const r = await fetchDocument("https://zeta.example/a.pdf", limits, async () => new Response(null, { status: 302, headers: { location: "https://10.0.0.1/x" } }));
    expect(r).toEqual({ ok: false, reason: "redirect" });
  });
  it("follows an allowed redirect and reports the final URL", async () => {
    let n = 0;
    const f = async () => (n++ === 0 ? new Response(null, { status: 301, headers: { location: "/files/manual.pdf" } }) : new Response("%PDF", { headers: { "content-type": "application/pdf" } }));
    const r = await fetchDocument("https://zeta.example/manual", limits, f as typeof fetch);
    expect(r.ok && r.finalUrl).toBe("https://zeta.example/files/manual.pdf");
  });
  it("rejects wrong types, oversize (header and streamed), errors and hangs", async () => {
    expect(await fetchDocument("https://zeta.example/a", limits, resp("x", "image/png"))).toEqual({ ok: false, reason: "type" });
    expect(await fetchDocument("https://zeta.example/a", limits, resp("x", "application/pdf", 200, { "content-length": "999999" }))).toEqual({ ok: false, reason: "too_large" });
    expect(await fetchDocument("https://zeta.example/a", limits, resp("x".repeat(9000)))).toEqual({ ok: false, reason: "too_large" });
    expect(await fetchDocument("https://zeta.example/a", limits, resp("no", "text/html", 404))).toEqual({ ok: false, reason: "status" });
    const hang = (_u: unknown, init?: RequestInit) => new Promise<Response>((_r, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("x"), { name: "AbortError" }))));
    expect(await fetchDocument("https://zeta.example/a", { ...limits, timeoutMs: 30 }, hang as typeof fetch)).toEqual({ ok: false, reason: "timeout" });
  });
});
