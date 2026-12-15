import { describe, expect, it } from "vitest";
import { checkUrl, fetchMedia, sniffImage, type MediaLimits } from "../../src/linq/media";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const limits: MediaLimits = { allowedHosts: ["cdn.linqapp.com"], maxBytes: 1000, timeoutMs: 500 };
const ok = (body: Uint8Array, headers: Record<string, string> = {}) => async () => new Response(body, { status: 200, headers });

describe("checkUrl (SSRF guard)", () => {
  it.each([
    ["http://cdn.linqapp.com/a.jpg", "url"],
    ["https://user:pw@cdn.linqapp.com/a.jpg", "url"],
    ["https://evil.example.com/a.jpg", "host"],
    ["https://cdn.linqapp.com.evil.example/a.jpg", "host"],
    ["https://169.254.169.254/latest/meta-data", "host"],
    ["https://localhost/a", "host"],
    ["https://cdn.linqapp.com:8443/a.jpg", "host"],
    ["not a url", "url"],
    ["file:///etc/passwd", "url"],
  ])("rejects %s", (u, why) => expect(checkUrl(u, limits)).toBe(why));
  it("accepts the allowlisted https host", () => expect(checkUrl("https://CDN.linqapp.com/a.jpg?sig=1", limits)).toBeInstanceOf(URL));
  it("permits http only when the test flag is set", () => {
    expect(checkUrl("http://cdn.linqapp.com/a", { ...limits, allowHttp: true })).toBeInstanceOf(URL);
  });
});

describe("sniffImage", () => {
  it("recognises the four allowed types and rejects others", () => {
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(sniffImage(new TextEncoder().encode("GIF89a"))).toBe("image/gif");
    expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBP"))).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("<html>"))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });
});

describe("fetchMedia", () => {
  const url = "https://cdn.linqapp.com/a.jpg";
  it("returns bytes and the SNIFFED mime, not the header", async () => {
    const r = await fetchMedia(url, limits, ok(JPEG, { "content-type": "image/png" }));
    expect(r).toMatchObject({ ok: true, mime: "image/jpeg" });
  });
  it("refuses a disallowed host without fetching", async () => {
    let called = false;
    const r = await fetchMedia("https://evil.example/a.jpg", limits, async () => { called = true; return new Response(JPEG); });
    expect(r).toEqual({ ok: false, reason: "host" });
    expect(called).toBe(false);
  });
  it("never follows redirects", async () => {
    let calls = 0;
    const r = await fetchMedia(url, limits, async (_u, init) => {
      calls++;
      expect(init?.redirect).toBe("manual");
      return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/" } });
    });
    expect(r).toEqual({ ok: false, reason: "redirect" });
    expect(calls).toBe(1);
  });
  it("maps non-2xx to status", async () => {
    expect(await fetchMedia(url, limits, async () => new Response("no", { status: 403 }))).toEqual({ ok: false, reason: "status", status: 403 });
  });
  it("rejects an oversized declared length", async () => {
    expect(await fetchMedia(url, limits, ok(JPEG, { "content-length": "999999" }))).toEqual({ ok: false, reason: "too_large" });
  });
  it("rejects an oversized streamed body even if the length is not declared", async () => {
    const big = new Uint8Array(5000); big.set(JPEG);
    expect(await fetchMedia(url, limits, async () => new Response(big))).toEqual({ ok: false, reason: "too_large" });
  });
  it("rejects non-image bytes", async () => {
    expect(await fetchMedia(url, limits, ok(new TextEncoder().encode("<html>hello</html>")))).toEqual({ ok: false, reason: "type" });
  });
  it("times out a hung download", async () => {
    const hang = (_u: unknown, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("x"), { name: "AbortError" }))));
    expect(await fetchMedia(url, { ...limits, timeoutMs: 30 }, hang as typeof fetch)).toEqual({ ok: false, reason: "timeout" });
  });
  it("maps a network error", async () => {
    expect(await fetchMedia(url, limits, async () => { throw new TypeError("fail"); })).toEqual({ ok: false, reason: "network" });
  });
});
